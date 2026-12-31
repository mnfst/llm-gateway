import { ModelDiscoveryService } from './model-discovery.service';
import type { ModelCatalogService } from '../model-catalog/model-catalog.service';
import { catalogModel } from '../model-catalog/model-catalog.testing';
import type { TenantProvider } from '../entities/tenant-provider.entity';
import type { CatalogModelEntry } from '../model-catalog/model-catalog.types';
import { offeredModels, type DiscoveredModel } from './model-fetcher';

function cached(id: string): DiscoveredModel {
  return {
    id,
    displayName: id,
    provider: 'openai',
    contextWindow: 200000,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    capabilityReasoning: false,
    capabilityCode: false,
    qualityScore: 3,
  };
}

function entry(id: string, extra: Partial<CatalogModelEntry> = {}): CatalogModelEntry {
  return {
    provider: 'openai',
    authType: 'subscription',
    id,
    name: id,
    wireId: null,
    status: 'active',
    contextWindow: null,
    maxOutputTokens: null,
    inputModalities: null,
    outputModalities: null,
    capabilities: [],
    inputPricePerToken: null,
    outputPricePerToken: null,
    firstSeenAt: null,
    params: null,
    ...extra,
  };
}

describe('ModelDiscoveryService — Manifest model catalog', () => {
  const connection = {
    id: 'tp-1',
    tenant_id: 'tenant-1',
    provider: 'openai',
    auth_type: 'subscription',
    is_active: true,
    cached_models: [cached('gpt-6-sol')],
    models_fetched_at: '2026-12-01T00:00:00.000Z',
  };

  const update = jest.fn().mockResolvedValue(undefined);
  beforeEach(() => update.mockClear());

  function build(catalog: Partial<ModelCatalogService> | null) {
    const providerRepo = { find: jest.fn().mockResolvedValue([connection]), update };
    const customProviderRepo = { find: jest.fn().mockResolvedValue([]) };
    return new ModelDiscoveryService(
      providerRepo as never,
      customProviderRepo as never,
      {} as never,
      null,
      null,
      null,
      null,
      null,
      null,
      catalog as ModelCatalogService | null,
    );
  }

  it('appends catalog models the stored list lacks, without a refresh', async () => {
    const modelsFor = jest.fn(() => [
      entry('gpt-6-sol'),
      entry('gpt-6.3-nova'),
      entry('gpt-5.2'),
      entry('gpt-old', { status: 'retired' }),
    ]);
    const models = await build({ modelsFor }).getModelsForAgent('tenant-1');
    expect(modelsFor).toHaveBeenCalledWith('openai', 'subscription');
    // gpt-5.2 is on the gateway's own ChatGPT blocklist, so the catalog cannot re-add it.
    expect(models.map((m) => m.id)).toEqual(['gpt-6-sol', 'gpt-6.3-nova']);
    expect(models[1]).toMatchObject({
      provider: 'openai',
      authType: 'subscription',
      inputPricePerToken: 0,
    });
  });

  it('reassembles a cached agent list as soon as a new catalog version loads', async () => {
    let version = 1;
    let entries = [entry('gpt-6-sol')];
    const service = build({ modelsFor: jest.fn(() => entries), version: () => version });
    expect((await service.getModelsForAgent('tenant-1', 'agent-1')).map((m) => m.id)).toEqual([
      'gpt-6-sol',
    ]);
    entries = [entry('gpt-6.3-nova')];
    expect(await service.getModelsForAgent('tenant-1', 'agent-1')).toHaveLength(1);
    version = 2;
    expect((await service.getModelsForAgent('tenant-1', 'agent-1')).map((m) => m.id)).toEqual([
      'gpt-6-sol',
      'gpt-6.3-nova',
    ]);
  });

  it('prefers the model a connection lists itself over one the catalog added to another', async () => {
    const service = build({
      modelsFor: (_provider: string, auth: string) =>
        auth === 'api_key' ? [entry('gpt-6-sol', { authType: 'api_key' }), entry('gpt-new')] : [],
    });
    const apiKey = { ...connection, id: 'tp-2', auth_type: 'api_key', cached_models: [] };
    (
      service as unknown as { providerRepo: { find: jest.Mock } }
    ).providerRepo.find.mockResolvedValue([connection, apiKey]);
    expect(await service.getModelForAgent('tenant-1', 'gpt-6-sol')).toMatchObject({
      authType: 'subscription',
    });
    expect(await service.getModelForAgent('tenant-1', 'gpt-new')).toMatchObject({
      authType: 'api_key',
      fromCatalog: true,
    });
  });

  it('says whether the catalog still serves a model, except one the gateway blocks', () => {
    const modelsFor = () => [entry('gpt-6-sol', { status: 'deprecated' }), entry('gpt-5.2')];
    const service = build({ modelsFor });
    expect(service.catalogStillServes('openai', 'subscription', 'gpt-6-sol')).toBe(true);
    expect(service.catalogStillServes('openai', 'subscription', 'gpt-5.2')).toBe(false);
    expect(build(null).catalogStillServes('openai', 'api_key', 'gpt-6-sol')).toBe(false);
  });

  it('lists exactly the stored models when no catalog is loaded', async () => {
    const models = await build(null).getModelsForAgent('tenant-1');
    expect(models.map((m) => m.id)).toEqual(['gpt-6-sol']);
  });

  it('keeps a plan model the catalog retired for its routes, and stops offering it', async () => {
    const modelsFor = () => [entry('gpt-6-sol', { status: 'retired' }), entry('gpt-7')];
    const models = await build({ modelsFor }).getModelsForAgent('tenant-1');
    expect(models.map((m) => [m.id, m.retired])).toEqual([
      ['gpt-6-sol', true],
      ['gpt-7', undefined],
    ]);
    expect(offeredModels(models).map((m) => m.id)).toEqual(['gpt-7']);
  });

  describe('a provider this gateway has no code for', () => {
    const acme = (cached_models: DiscoveredModel[] | null = null) =>
      ({
        ...connection,
        provider: 'acme',
        auth_type: 'api_key',
        region: 'openai:https://api.acme.ai/v1',
        cached_models,
      }) as unknown as TenantProvider;

    it('stores the list the catalog gives, without calling the provider', async () => {
      const service = build({
        modelsFor: () => [
          catalogModel({ id: 'zai/glm-4.5', name: 'GLM 4.5', capabilities: ['tools', 'stream'] }),
          catalogModel({ id: 'older', status: 'deprecated' }),
          catalogModel({ id: 'gone', status: 'retired' }),
          catalogModel({ id: 'glm:batch' }),
          catalogModel({ id: 'painter', outputModalities: ['image'] }),
        ],
      });
      const row = acme();
      const models = await service.discoverModels(row);
      expect(models.map((m) => m.id)).toEqual(['zai/glm-4.5', 'older']);
      expect(models[0]).toMatchObject({
        displayName: 'GLM 4.5',
        provider: 'acme',
        authType: 'api_key',
        inputPricePerToken: 0.000001,
        capabilities: ['tools', 'stream'],
      });
      expect(models[1]!.capabilities).toEqual(['stream']);
      expect(models[0]).not.toHaveProperty('fromCatalog');
      expect(update).toHaveBeenCalledWith('tp-1', {
        cached_models: models,
        models_fetched_at: row.models_fetched_at,
      });
    });

    it('keeps the list it has when the catalog cannot say', async () => {
      const row = acme([cached('acme-1')]);
      expect(await build(null).discoverModels(row)).toEqual([cached('acme-1')]);
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('gives the Models page the list the routes read, catalog additions included', async () => {
    const service = build({ modelsFor: () => [entry('gpt-6-sol'), entry('gpt-6.3-nova')] });
    const [{ connection: served, models }] = await service.listConnectionModels('tenant-1');
    expect(served.id).toBe('tp-1');
    expect(models.map((m) => m.id)).toEqual(['gpt-6-sol', 'gpt-6.3-nova']);
    expect(models[1]).toMatchObject({ fromCatalog: true, authType: 'subscription' });
    expect((await service.getModelsForAgent('tenant-1')).map((m) => m.id)).toEqual(
      models.map((m) => m.id),
    );
  });

  const find = (service: ModelDiscoveryService) =>
    (service as unknown as { providerRepo: { find: jest.Mock } }).providerRepo.find;
  const choice = (models: string[], known: string[]) => ({
    ...connection,
    model_selection: { models, initial: null, known },
  });

  it('turns on a model the catalog adds after an account chose its models', async () => {
    const service = build({ modelsFor: () => [entry('gpt-6-sol'), entry('gpt-6.3-nova')] });
    const chosen = choice(['gpt-6-sol'], ['gpt-6-sol']);
    find(service).mockResolvedValue([chosen]);
    expect((await service.getModelsForAgent('tenant-1')).map((m) => m.id)).toEqual([
      'gpt-6-sol',
      'gpt-6.3-nova',
    ]);
    expect(service.selectionOf(chosen as unknown as TenantProvider)?.models).toEqual([
      'gpt-6-sol',
      'gpt-6.3-nova',
    ]);
  });

  it('keeps a catalog model off once the account knew it and left it out', async () => {
    const service = build({ modelsFor: () => [entry('gpt-6-sol'), entry('gpt-6.3-nova')] });
    const chosen = choice(['gpt-6-sol'], ['gpt-6-sol', 'gpt-6.3-nova']);
    find(service).mockResolvedValue([chosen]);
    expect((await service.getModelsForAgent('tenant-1')).map((m) => m.id)).toEqual(['gpt-6-sol']);
    // Still listed as served, so a request that names it is told it is off, not unknown.
    expect((await service.listServedModels('tenant-1', 'agent-1')).map((m) => m.id)).toEqual([
      'gpt-6-sol',
      'gpt-6.3-nova',
    ]);
  });

  const store = (service: ModelDiscoveryService, row: object, models: DiscoveredModel[]) =>
    (
      service as unknown as {
        storeModels: (p: TenantProvider, m: DiscoveredModel[], o: object) => Promise<unknown>;
      }
    ).storeModels(row as TenantProvider, models, {});

  it('counts what the catalog adds today as known when a first choice is settled', async () => {
    const service = build({ modelsFor: () => [entry('gpt-6-sol'), entry('gpt-6.3-nova')] });
    const row = choice(['gpt-6-sol'], []);
    await store(service, row, [cached('gpt-6-sol')]);
    expect(row.model_selection).toEqual({
      models: ['gpt-6-sol'],
      initial: null,
      known: ['gpt-6-sol', 'gpt-6.3-nova'],
    });
    // Chosen with it in sight, so it stays off.
    expect(service.selectionOf(row as unknown as TenantProvider)?.models).toEqual(['gpt-6-sol']);
  });

  it('keeps a catalog model on once the provider lists it itself', async () => {
    const service = build({ modelsFor: () => [entry('gpt-6-sol'), entry('gpt-6.3-nova')] });
    const row = choice(['gpt-6-sol'], ['gpt-6-sol']);
    await store(service, row, [cached('gpt-6-sol'), cached('gpt-6.3-nova'), cached('gpt-7')]);
    // The provider's own new model stays off; the one the catalog had turned on stays on.
    expect(row.model_selection.models).toEqual(['gpt-6-sol', 'gpt-6.3-nova']);
    expect(update).toHaveBeenCalledWith(
      'tp-1',
      expect.objectContaining({ model_selection: row.model_selection }),
    );
  });

  it('leaves a settled choice alone on a refresh that carries nothing over', async () => {
    const service = build({ modelsFor: () => [] });
    const row = choice(['gpt-6-sol'], ['gpt-6-sol']);
    await store(service, row, [cached('gpt-6-sol'), cached('gpt-7')]);
    expect(row.model_selection.models).toEqual(['gpt-6-sol']);
    expect(update.mock.calls[0][1]).not.toHaveProperty('model_selection');
  });

  it('reads the choice as it is where the account uses every model, or on a custom provider', () => {
    const service = build({ modelsFor: () => [entry('gpt-6.3-nova')] });
    expect(service.selectionOf(connection as unknown as TenantProvider)).toBeNull();
    const custom = { ...choice(['a'], ['a']), provider: 'custom:1' };
    expect(service.selectionOf(custom as unknown as TenantProvider)).toBe(custom.model_selection);
  });

  it('lists a model once per way of connecting, the stored one first', () => {
    const service = build({ modelsFor: () => [entry('gpt-6.3-nova'), entry('gpt-6.3-nova')] });
    const twice = { ...connection, cached_models: [cached('gpt-6-sol'), cached('gpt-6-sol')] };
    const models = service.connectionModels(twice as unknown as TenantProvider);
    expect(models.map((m) => m.id)).toEqual(['gpt-6-sol', 'gpt-6.3-nova']);
  });
});
