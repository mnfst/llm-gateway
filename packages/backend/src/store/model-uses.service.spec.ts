import type { ModelItem } from 'manifest-shared';
import { ModelUsesService, replacementChoices } from './model-uses.service';

const offer = (part: object) => ({
  provider: 'openai',
  provider_name: 'OpenAI',
  auth_type: 'api_key',
  model: 'gpt-4o',
  request_model: null,
  input_price: 2,
  output_price: 8,
  context_window: null,
  connections: [{ id: 'c1', label: 'Work', active: true }],
  ...part,
});
const ITEM = {
  kind: 'model',
  id: 'openai/gpt-4o',
  name: 'GPT-4o',
  context_window: 128,
  features: [],
  output_modalities: ['text'],
  offers: [
    offer({}),
    offer({
      auth_type: 'subscription',
      input_price: null,
      connections: [{ id: 'c2', label: 'Plan', active: false }],
    }),
    offer({ provider: 'openrouter', connections: [], input_price: 1 }),
  ],
} as unknown as ModelItem;
const ROUTE = { provider: 'OpenAI', authType: 'api_key', model: 'gpt-4o' };

describe('ModelUsesService', () => {
  const setup = (over: Record<string, object[]> = {}) => {
    const query: Record<string, jest.Mock> = {
      getRawMany: jest.fn().mockResolvedValue(over.named ?? []),
    };
    for (const method of ['select', 'addSelect', 'where', 'andWhere', 'groupBy', 'addGroupBy']) {
      query[method] = jest.fn().mockReturnValue(query);
    }
    query.orderBy = jest.fn().mockReturnValue(query);
    const agents = new Map(
      ((over.agents ?? [{ id: 'a1', name: 'hermes', display_name: ' ' }]) as { id: string }[]).map(
        (agent) => [agent.id, agent],
      ),
    );
    const repo = (rows: object[] = []) => ({ find: jest.fn().mockResolvedValue(rows) }) as never;
    return new ModelUsesService(
      { listModels: jest.fn().mockResolvedValue([ITEM]) } as never,
      { load: jest.fn().mockResolvedValue({ agents, usages: over.usages ?? [] }) } as never,
      repo(over.access),
      { createQueryBuilder: () => query } as never,
      repo(over.params),
      repo(over.redirects),
    );
  };

  it('answers nothing without a tenant or a key', async () => {
    expect(await setup().read(null, {})).toEqual({ uses: [], keys: [], choices: [] });
    expect((await setup({ agents: [] }).read('t', {})).uses).toEqual([]);
  });

  it('adds the requests that name a model, once per name, and not the redirected ones', async () => {
    const row = { agent_id: 'a1', provider: 'openai', model: 'gpt-4o', requests: '3' };
    const named = [
      { ...row, auth_type: 'subscription' },
      { ...row, auth_type: 'api_key', requests: '2' },
      { ...row, auth_type: null, model: 'gone' },
      { ...row, model: 'old' },
      { ...row, agent_id: 'deleted' },
    ];
    const redirects = [
      { agent_id: 'a1', from_provider: 'openai', from_model: 'old', to_route: ROUTE },
      { agent_id: 'deleted', from_provider: 'openai', from_model: 'old', to_route: ROUTE },
    ];
    const { uses } = await setup({ named, redirects }).read('t', {});
    expect(uses.map((use) => [use.where, use.where_name, use.requests, use.name])).toEqual([
      ['redirect', 'openai/old', null, 'GPT-4o'],
      ['named', 'gpt-4o', 5, 'GPT-4o'],
      ['named', 'gone', 3, 'gone'],
    ]);
    expect(uses[0].listed).toEqual({ ...ROUTE, provider: 'openai' });
    expect(uses[1].route.authType).toBe('subscription');
    expect(uses[2].listed).toEqual({ provider: 'openai', authType: 'api_key', model: 'gone' });
  });

  it('says which rules have parameters for the model', async () => {
    const usage = {
      agentId: 'a1',
      where: 'tier',
      whereName: 'default',
      scopeKey: 'tier:default',
      role: 'primary',
      position: 0,
      live: true,
      route: ROUTE,
    };
    const saved = {
      agent_id: 'a1',
      scope_key: 'tier:default',
      provider: 'openai',
      auth_type: 'api_key',
      model_name: 'gpt-4o',
      params: { temperature: 1 },
    };
    const has = async (params: object) =>
      (await setup({ usages: [usage], params: [params] }).read('t', { agent: 'hermes' })).uses[0]
        .has_params;
    expect(await has(saved)).toBe(true);
    const access = [{ agent_id: 'a1', tenant_provider_id: 'c1' }, { agent_id: 'a2' }];
    expect((await setup({ access }).read('t', {})).keys[0].connections).toEqual(['c1']);
    expect(await has({ ...saved, params: {} })).toBe(false);
    expect(await has({ ...saved, model_name: 'x' })).toBe(false);
  });

  it('offers what a connection lists, a plan compared with the cheapest price elsewhere', () => {
    const choices = replacementChoices([ITEM]);
    expect(choices.map((c) => [c.authType, c.connections, c.compare_price])).toEqual([
      ['api_key', ['c1'], 10],
      ['subscription', [], 9],
    ]);
    expect(choices[0].context_window).toBe(128);
    const bare = { ...ITEM, offers: [offer({ output_price: null, context_window: 5 })] };
    expect(replacementChoices([bare as never])[0]).toMatchObject({
      compare_price: null,
      context_window: 5,
    });
  });
});
