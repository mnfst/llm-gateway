import type { ModelItem } from 'manifest-shared';
import { StoreKeysService } from './store-keys.service';

const route = (model: string, provider = 'openai') => ({ provider, authType: 'api_key', model });
const usage = (agentId: string, model: string, over: object = {}) => ({
  agentId,
  where: 'tier',
  whereName: 'default',
  role: 'primary',
  position: 0,
  live: true,
  route: route(model),
  ...over,
});
const agent = (id: string, over: object = {}) => ({
  id,
  name: id,
  display_name: null,
  agent_platform: null,
  complexity_routing_enabled: false,
  allowed_models: null,
  ...over,
});
const offer = (provider: string, model: string, connections: object[]) => ({
  provider,
  auth_type: 'api_key',
  model,
  connections,
});
const ITEM = {
  id: 'openai/gpt-4o',
  offers: [
    offer('openai', 'gpt-4o', [
      { id: 'c1', active: true },
      { id: 'c2', active: false },
    ]),
    offer('openrouter', 'openai/gpt-4o', []),
  ],
} as unknown as ModelItem;

describe('StoreKeysService', () => {
  const setup = (
    over: {
      agents?: object[];
      usages?: object[];
      access?: object[];
      named?: object[];
      redirects?: object[];
    } = {},
    item = ITEM,
  ) => {
    const query: Record<string, jest.Mock> = {
      getRawMany: jest.fn().mockResolvedValue(over.named ?? []),
    };
    for (const method of [
      'select',
      'addSelect',
      'where',
      'andWhere',
      'groupBy',
      'addGroupBy',
      'orderBy',
    ]) {
      query[method] = jest.fn().mockReturnValue(query);
    }
    const access = { find: jest.fn().mockResolvedValue(over.access ?? []) };
    const agents = new Map((over.agents ?? []).map((a) => [(a as { id: string }).id, a]));
    const routes = { load: jest.fn().mockResolvedValue({ agents, usages: over.usages ?? [] }) };
    const service = new StoreKeysService(
      { listModels: jest.fn().mockResolvedValue([item]) } as never,
      routes as never,
      access as never,
      { createQueryBuilder: () => query } as never,
      { find: jest.fn().mockResolvedValue(over.redirects ?? []) } as never,
    );
    return { service, access, routes };
  };

  it('answers null for an unknown model, and nothing for an account without a tenant', async () => {
    const { service, routes } = setup();
    expect(await service.listKeys('t1', 'x/y')).toBeNull();
    expect(await service.listKeys(null, ITEM.id)).toEqual([]);
    expect(routes.load).not.toHaveBeenCalled();
  });

  it('says where each key routes to the model, whoever serves it there', async () => {
    const { service } = setup({
      agents: [agent('hermes', { display_name: ' Hermes ', agent_platform: 'hermes' }), agent('b')],
      redirects: [{ agent_id: 'b', from_model: 'old', to_route: usage('b', 'gpt-4o').route }],
      usages: [
        usage('hermes', 'gpt-4o'),
        usage('hermes', 'gpt-4o-mini', { role: 'fallback', position: 1 }),
        usage('b', 'openai/gpt-4o', {
          where: 'header',
          whereName: 'Premium',
          role: 'fallback',
          position: 2,
          live: false,
          route: route('openai/gpt-4o', 'openrouter'),
        }),
      ],
    });
    const [hermes, b] = (await service.listKeys('t1', ITEM.id))!;
    expect(b.redirects).toEqual(['old']);
    expect(hermes).toEqual({
      redirects: [],
      name: 'hermes',
      display_name: 'Hermes',
      platform: 'hermes',
      can_use: false,
      limited: false,
      routes: [
        {
          where: 'tier',
          where_name: 'default',
          role: 'primary',
          position: 0,
          live: true,
          route: route('gpt-4o'),
        },
      ],
      named: null,
    });
    expect(b.display_name).toBe('b');
    expect(b.routes).toEqual([
      expect.objectContaining({ where_name: 'Premium', position: 2, live: false }),
    ]);
  });

  it('counts the requests that asked for the model by name', async () => {
    const { service } = setup({
      agents: [agent('a'), agent('b')],
      named: [
        { ...route('gpt-4o'), agent_id: 'a', requests: '3', last_at: new Date(5000) },
        {
          ...route('openai/gpt-4o', 'openrouter'),
          agent_id: 'a',
          requests: '2',
          last_at: new Date(9000),
        },
        { ...route('gpt-4o-mini'), agent_id: 'b', requests: '9', last_at: new Date(1) },
      ],
    });
    const [a, b] = (await service.listKeys('t1', ITEM.id))!;
    expect(a.named).toEqual({ requests: 5, last_at: new Date(9000).toISOString() });
    expect(b.named).toBeNull();
  });

  it('lets a key use the model through a connection it has, within its own list', async () => {
    const access = ['open', 'limited', 'refused', 'other'].map((agent_id) => ({
      agent_id,
      tenant_provider_id: agent_id === 'other' ? 'c2' : 'c1',
    }));
    const { service } = setup({
      agents: [
        agent('open'),
        agent('limited', { allowed_models: [route('gpt-4o')] }),
        agent('refused', { allowed_models: [route('gpt-4o-mini')] }),
        agent('other'),
        agent('none'),
      ],
      access,
    });
    const keys = (await service.listKeys('t1', ITEM.id))!;
    expect(keys.filter((key) => key.can_use).map((key) => key.name)).toEqual(['open', 'limited']);
  });

  it('reads no access for a model nobody is connected to', async () => {
    const item = { ...ITEM, offers: [offer('openrouter', 'openai/gpt-4o', [])] };
    const { service, access } = setup({ agents: [agent('a')] }, item as unknown as ModelItem);
    expect((await service.listKeys('t1', ITEM.id))![0].can_use).toBe(false);
    expect(access.find).not.toHaveBeenCalled();
  });
});
