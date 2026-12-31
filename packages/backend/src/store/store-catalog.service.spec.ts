import { SHARED_PROVIDER_BY_ID, type AuthType } from 'manifest-shared';
import type { TenantProvider } from '../entities/tenant-provider.entity';
import type { CatalogModelEntry } from '../model-catalog/model-catalog.types';
import type { OfferedProvider } from '../model-catalog/provider-offer';
import type { DiscoveredModel } from '../model-discovery/model-fetcher';
import { StoreCatalogService } from './store-catalog.service';

const native = (id: string) => ({
  id,
  name: id.toUpperCase(),
  inputPricePerToken: 0.000001,
  outputPricePerToken: 0.000002,
  capabilities: [],
  inputModalities: ['text'],
  outputModalities: ['text'],
});

/** What this gateway carries itself (models.dev). */
const CATALOG: Record<string, string[]> = {
  openai: ['gpt-5.5', 'gpt-retired'],
  copilot: ['gpt-5.5'],
  'opencode-zen': ['big-pickle'],
  // Not in the model catalog: never offered, whatever the gateway knows.
  pioneer: ['pioneer-1'],
};

const offered = (id: string, name: string, ...ways: [AuthType, boolean?][]): OfferedProvider => ({
  id,
  name,
  description: null,
  logo: null,
  color: null,
  sortOrder: 0,
  connections: ways.map(([authType, closed = false]) => ({
    authType,
    label: null,
    note: null,
    closed,
    keyPrefix: null,
    keyUrl: null,
    connect: 'builtin',
    apiSurface: null,
    modelsFromCatalog: false,
  })),
});

/** The providers Manifest's model catalog offers. */
const OFFERED: OfferedProvider[] = [
  offered('openai', 'OpenAI', ['api_key'], ['subscription']),
  offered('copilot', 'GitHub Copilot', ['subscription']),
  offered('opencode-zen', 'OpenCode Zen', ['api_key']),
  offered('openrouter', 'OpenRouter', ['api_key']),
  offered('acme', 'Acme AI', ['api_key']),
  offered('anthropic', 'Anthropic', ['api_key'], ['subscription', true]),
  offered('ollama', 'Ollama', ['local']),
];

const listed = (over: Partial<CatalogModelEntry>): CatalogModelEntry => ({
  provider: 'acme',
  authType: 'api_key',
  id: 'acme-large',
  name: 'Acme Large',
  wireId: null,
  status: 'active',
  contextWindow: 64000,
  maxOutputTokens: null,
  inputModalities: ['text'],
  outputModalities: ['text'],
  capabilities: ['tools', 'reasoning'],
  inputPricePerToken: 0.000003,
  outputPricePerToken: 0.000009,
  firstSeenAt: null,
  params: null,
  ...over,
});

const connection = (over: Partial<TenantProvider>) =>
  ({
    id: 'c1',
    label: 'Main',
    provider: 'openai',
    auth_type: 'api_key',
    model_selection: null,
    ...over,
  }) as TenantProvider;
const model = (over: Partial<DiscoveredModel>) =>
  ({ id: 'gpt-5.5', displayName: 'GPT-5.5', provider: 'openai', ...over }) as DiscoveredModel;

describe('StoreCatalogService', () => {
  const listConnectionModels = jest.fn();
  let catalogModels: Record<string, CatalogModelEntry[]> = {};
  const service = new StoreCatalogService(
    {
      getModelsForProvider: (provider: string) => (CATALOG[provider] ?? []).map(native),
      lookupModelCapabilities: (_provider: string, id: string) =>
        id === 'z-ai/glm-5' ? { reasoning: true, capabilities: ['tools'] } : null,
    } as never,
    {
      getAll: () =>
        new Map([
          ['z-ai/glm-5', { input: 0.000002, output: 0.000008, displayName: 'GLM-5' }],
          ['openai/gpt-5.5', { input: 0.000001, output: 0.000002 }],
        ]),
    } as never,
    {
      listSubscriptionModels: (provider: string) =>
        provider === 'openai' ? [{ id: 'gpt-plan', contextWindow: 9 }] : [],
    } as never,
    {
      listConnectionModels,
      selectionOf: (p: { model_selection?: unknown }) => p.model_selection ?? null,
    } as never,
    {
      modelsFor: (provider: string, authType: string) =>
        catalogModels[`${provider}|${authType}`] ?? [],
      provider: (id: string) => OFFERED.find((p) => p.id === id) ?? null,
    } as never,
    { list: () => ({ source: 'catalog', version: 1, providers: OFFERED }) } as never,
  );
  const offers = async (tenant: string | null, id: string) =>
    (await service.findModel(tenant, id))?.offers.map(
      (o) => `${o.provider}/${o.auth_type}/${o.model}`,
    );

  beforeEach(() => {
    listConnectionModels.mockReset().mockResolvedValue([]);
    catalogModels = {};
  });

  it('offers a model with the id and the payment each provider really uses', async () => {
    expect(await offers(null, 'openai/gpt-5-5')).toEqual(
      expect.arrayContaining([
        'openai/api_key/gpt-5.5',
        'copilot/subscription/copilot/gpt-5.5',
        'openrouter/api_key/openai/gpt-5.5',
      ]),
    );
    expect(await offers(null, 'opencode-zen/big-pickle')).toEqual([
      'opencode-zen/api_key/opencode-zen/big-pickle',
    ]);
    expect(await service.findModel(null, 'zai/glm-5')).toMatchObject({
      name: 'GLM-5',
      features: expect.arrayContaining(['reasoning', 'tools']),
    });
    expect(await service.findModel(null, 'openai/gpt-plan')).toMatchObject({ context_window: 9 });
    expect(listConnectionModels).not.toHaveBeenCalled();
  });

  it('shows what a connected account can really call, and what it chose', async () => {
    listConnectionModels.mockResolvedValue([
      { connection: connection({}), models: [model({}), model({ id: 'gpt-extra' })] },
      {
        connection: connection({
          id: 'c2',
          label: 'Second',
          model_selection: { models: [], initial: null, known: [] },
        }),
        models: [model({})],
      },
      { connection: connection({ id: 'c3', provider: 'unknown' }), models: [] },
      {
        connection: connection({ id: 'c4', provider: 'custom:x', auth_type: 'local' }),
        models: [model({ id: 'custom:x/llm', provider: 'custom:x', providerName: 'My box' })],
      },
      {
        connection: connection({ id: 'c5', provider: 'new-one' }),
        models: [model({ id: 'fresh', provider: 'new-one' })],
      },
    ]);

    const gpt = await service.findModel('t1', 'openai/gpt-5-5');
    expect(gpt?.active).toBe(true);
    expect(gpt?.offers.find((o) => o.provider === 'openai' && o.auth_type === 'api_key')).toEqual(
      expect.objectContaining({
        input_price: null,
        connections: [
          { id: 'c1', label: 'Main', active: true },
          { id: 'c2', label: 'Second', active: false },
        ],
      }),
    );
    // Listed publicly, but not by this account's connection.
    expect(await service.findModel('t1', 'openai/gpt-retired')).toBeNull();
    expect(await service.findModel('t1', 'custom:x/llm')).toMatchObject({ maker_name: 'My box' });
    expect(await service.findModel('t1', 'new-one/fresh')).toMatchObject({
      offers: [{ provider_name: 'new-one' }],
    });
  });

  it('offers the providers of the model catalog only, with the models it gives them', async () => {
    catalogModels = {
      'acme|api_key': [
        listed({}),
        listed({ id: 'acme-old', name: 'Acme Old', status: 'deprecated' }),
        listed({ id: 'acme-small', name: 'Acme Small', contextWindow: null }),
      ],
      'openai|api_key': [listed({ provider: 'openai', id: 'gpt-6', name: 'GPT-6' })],
      'openai|subscription': [
        listed({ provider: 'openai', authType: 'subscription', id: 'gpt-6', name: 'GPT-6' }),
      ],
      'anthropic|subscription': [
        listed({ provider: 'anthropic', authType: 'subscription', id: 'claude-plan' }),
      ],
      'ollama|local': [listed({ provider: 'ollama', authType: 'local', id: 'llama' })],
    };

    // A provider this gateway has no code for, named and described by the catalog.
    expect(await service.findModel(null, 'acme/acme-large')).toMatchObject({
      name: 'Acme Large',
      context_window: 64000,
      features: expect.arrayContaining(['reasoning', 'tools']),
      offers: [{ provider: 'acme', provider_name: 'Acme AI', input_price: 3, output_price: 9 }],
    });
    // Nobody published its context window, so the store says nothing.
    expect(await service.findModel(null, 'acme/acme-small')).toMatchObject({
      context_window: null,
    });
    expect(await service.findModel(null, 'acme/acme-old')).toBeNull();

    // The catalog's list takes the place of the one this gateway carries.
    expect(await offers(null, 'openai/gpt-6')).toEqual([
      'openai/api_key/gpt-6',
      'openai/subscription/gpt-6',
    ]);
    const plan = (await service.findModel(null, 'openai/gpt-6'))?.offers[1];
    expect(plan).toMatchObject({ auth_type: 'subscription', input_price: null });
    expect(await offers(null, 'openai/gpt-5-5')).toEqual([
      'copilot/subscription/copilot/gpt-5.5',
      'openrouter/api_key/openai/gpt-5.5',
    ]);

    const everything = service.listPublicModels().flatMap((item) => item.offers);
    // Not in the catalog, closed to new accounts, or a local server: nothing to get.
    expect(everything.some((offer) => offer.provider === 'pioneer')).toBe(false);
    expect(everything.some((offer) => offer.model === 'claude-plan')).toBe(false);
    expect(everything.some((offer) => offer.provider === 'ollama')).toBe(false);
  });

  it('names a connection after the catalog, then after this gateway, then by its id', async () => {
    listConnectionModels.mockResolvedValue([
      {
        connection: connection({ provider: 'acme' }),
        models: [model({ id: 'acme-large', provider: 'acme' })],
      },
      {
        connection: connection({ id: 'c2', provider: 'gemini' }),
        models: [model({ id: 'gemini-9', provider: 'gemini' })],
      },
    ]);
    expect(await service.findModel('t1', 'acme/acme-large')).toMatchObject({
      offers: [{ provider_name: 'Acme AI' }],
    });
    const names = (await service.listModels('t1'))
      .flatMap((item) => item.offers)
      .filter((offer) => offer.provider === 'gemini')
      .map((offer) => offer.provider_name);
    expect(names).toEqual([SHARED_PROVIDER_BY_ID.get('gemini')!.displayName]);
  });
});
