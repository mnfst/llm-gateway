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
});
