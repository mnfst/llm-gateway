import type { TenantProvider } from '../entities/tenant-provider.entity';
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

const CATALOG: Record<string, string[]> = {
  openai: ['gpt-5.5', 'gpt-retired'],
  copilot: ['gpt-5.5'],
  'opencode-zen': ['big-pickle'],
};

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
    { listConnectionModels } as never,
  );
  const offers = async (tenant: string | null, id: string) =>
    (await service.findModel(tenant, id))?.offers.map(
      (o) => `${o.provider}/${o.auth_type}/${o.model}`,
    );

  beforeEach(() => listConnectionModels.mockReset().mockResolvedValue([]));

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
});
