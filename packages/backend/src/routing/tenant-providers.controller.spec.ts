import { IsNull, Not } from 'typeorm';
import { TenantProvidersController } from './tenant-providers.controller';
import type { TenantContext } from '../common/decorators/tenant-context.decorator';
import type { TenantProvider } from '../entities/tenant-provider.entity';

/** What a connection serves when the model catalog adds nothing to it. */
const storedModels = {
  selectionOf: (p: { model_selection?: unknown }) => p.model_selection ?? null,
  connectionModels: (p: { cached_models?: unknown }) =>
    Array.isArray(p.cached_models) ? p.cached_models : [],
};

describe('TenantProvidersController', () => {
  const previousMode = process.env['MANIFEST_MODE'];
  const ctx: TenantContext = { tenantId: 'tenant-1', userId: 'user-1' };

  beforeEach(() => {
    process.env['MANIFEST_MODE'] = 'cloud';
  });

  afterAll(() => {
    if (previousMode === undefined) delete process.env['MANIFEST_MODE'];
    else process.env['MANIFEST_MODE'] = previousMode;
  });

  const makeProvider = (id: string, label: string): TenantProvider =>
    ({
      id,
      tenant_id: 'tenant-1',
      created_by_user_id: 'user-1',
      agent_id: null,
      provider: 'openai',
      auth_type: 'api_key',
      label,
      priority: 0,
      api_key_encrypted: 'encrypted-same-key',
      key_prefix: 'sk-test',
      region: null,
      is_active: true,
      connected_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      cached_models: [{ id: 'gpt-4o' }] as never,
      models_fetched_at: '2026-01-01T00:00:00.000Z',
      model_selection: null,
      removed_at: null,
    }) as TenantProvider;

  describe('refreshing one connection', () => {
    const connection = makeProvider('connection-id', 'Second key');
    const findOne = jest.fn();
    const discoverModels = jest.fn();
    const routingCache = { invalidateAgent: jest.fn(), invalidateTenant: jest.fn() };
    const controller = new TenantProvidersController(
      { findOne } as never,
      {} as never,
      {} as never,
      { listOwnedAgentIds: jest.fn().mockResolvedValue(['agent-id']) } as never,
      { discoverModels } as never,
      routingCache as never,
      {} as never,
    );

    beforeEach(() => {
      jest.clearAllMocks();
      findOne.mockResolvedValue(connection);
      discoverModels.mockResolvedValue([{ id: 'gpt-4o' }]);
    });

    it('refreshes only the selected active connection owned by the tenant', async () => {
      await expect(controller.refreshConnectionModels(ctx, connection.id)).resolves.toEqual({
        ok: true,
      });
      expect(findOne).toHaveBeenCalledWith({
        where: { id: connection.id, tenant_id: ctx.tenantId, is_active: true },
      });
      expect(discoverModels).toHaveBeenCalledWith(connection, {
        forceRefresh: true,
        requireFreshModels: true,
      });
      expect(routingCache.invalidateAgent).toHaveBeenCalledWith('agent-id');
      expect(routingCache.invalidateTenant).toHaveBeenCalledWith(ctx.tenantId);
    });

    it('rejects an unavailable connection before contacting the provider', async () => {
      findOne.mockResolvedValueOnce(null);
      await expect(
        controller.refreshConnectionModels(ctx, 'other-tenant-id'),
      ).rejects.toMatchObject({ status: 404 });
      expect(discoverModels).not.toHaveBeenCalled();
    });

    it('returns a model refresh error when discovery fails', async () => {
      discoverModels.mockRejectedValueOnce(new Error('Discovery failed'));
      await expect(controller.refreshConnectionModels(ctx, connection.id)).rejects.toMatchObject({
        status: 502,
        message: 'Could not refresh models for this connection',
      });
      expect(routingCache.invalidateTenant).not.toHaveBeenCalled();
    });
  });

  describe('enabling one connection on every agent', () => {
    const connection = makeProvider('connection-id', 'Shared');
    const findOne = jest.fn();
    const enableProviderForAllAgents = jest.fn();
    const controller = new TenantProvidersController(
      { findOne } as never,
      {} as never,
      {} as never,
      { enableProviderForAllAgents } as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    beforeEach(() => {
      jest.clearAllMocks();
      enableProviderForAllAgents.mockResolvedValue(undefined);
    });

    it("enables the tenant's active connection on every agent", async () => {
      findOne.mockResolvedValueOnce(connection);
      await expect(controller.enableConnectionForAllAgents(ctx, connection.id)).resolves.toEqual({
        ok: true,
      });
      expect(findOne).toHaveBeenCalledWith({
        where: { id: connection.id, tenant_id: ctx.tenantId, is_active: true },
      });
      expect(enableProviderForAllAgents).toHaveBeenCalledWith(ctx.tenantId, connection.id);
    });

    it('404s for a connection the tenant does not own', async () => {
      findOne.mockResolvedValueOnce(null);
      await expect(
        controller.enableConnectionForAllAgents(ctx, 'other-tenant-id'),
      ).rejects.toMatchObject({ status: 404 });
      expect(enableProviderForAllAgents).not.toHaveBeenCalled();
    });
  });

  it('lists multiple provider rows without deleting them', async () => {
    const providerRepo = {
      find: jest
        .fn()
        .mockResolvedValue([
          makeProvider('provider-agent-a', 'Default'),
          makeProvider('provider-agent-b', 'Default [provider-agent-b]'),
        ]),
      delete: jest.fn(),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(providerRepo.find).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', removed_at: IsNull() },
    });
    expect(providerRepo.delete).not.toHaveBeenCalled();
    expect(result.providers).toEqual([
      expect.objectContaining({
        provider: 'openai',
        auth_type: 'api_key',
        connection_count: 2,
        connections: [
          expect.objectContaining({ id: 'provider-agent-a', label: 'Default' }),
          expect.objectContaining({
            id: 'provider-agent-b',
            label: 'Default [provider-agent-b]',
          }),
        ],
      }),
    ]);
  });

  it('does not expose usage fields (split out to /providers/usage)', async () => {
    const providerRepo = {
      find: jest.fn().mockResolvedValue([makeProvider('p1', 'Default')]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    // The slim config endpoint must NOT carry any usage stats.
    expect(result.providers[0]).not.toHaveProperty('consumption_tokens');
    expect(result.providers[0]).not.toHaveProperty('consumption_messages');
    expect(result.providers[0]).not.toHaveProperty('consumption_cost');
    expect(result.providers[0]).not.toHaveProperty('last_used_at');
    expect(result.providers[0]).not.toHaveProperty('sparkline_7d');
  });

  it('returns empty providers when tenant has none', async () => {
    const providerRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers).toEqual([]);
    expect(result.model_counts).toEqual({});
  });

  it('hides legacy built-in local rows in cloud but keeps tunneled custom providers', async () => {
    const providerRepo = {
      find: jest.fn().mockResolvedValue([
        { ...makeProvider('ollama-row', 'Default'), provider: 'ollama', auth_type: 'local' },
        {
          ...makeProvider('tunnel-row', 'Default'),
          provider: 'custom:runtime-id',
          auth_type: 'local',
        },
      ]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([{ id: 'runtime-id', name: 'LM Studio' }]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers.map((provider) => provider.provider)).toEqual(['custom:runtime-id']);
  });

  it('lists the removed connections that served requests when asked for history', async () => {
    const live = makeProvider('live-row', 'Default');
    const gone = {
      ...makeProvider('gone-row', 'Old'),
      is_active: false,
      removed_at: '2026-12-20 10:00:00',
    };
    const unused = { ...makeProvider('unused-row', 'Spare'), removed_at: '2026-12-21 10:00:00' };
    const lab = {
      ...makeProvider('lab-row', 'Default'),
      provider: 'custom:lab-id',
      removed_at: '2026-12-22 10:00:00',
    };
    const providerRepo = {
      find: jest
        .fn()
        .mockResolvedValueOnce([live])
        .mockResolvedValueOnce([gone, unused, lab])
        .mockResolvedValueOnce([live])
        .mockResolvedValueOnce([]),
      query: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'gone-row' }, { id: 'lab-row' }])
        .mockResolvedValueOnce([{ id: 'lab-id', name: 'Lab' }])
        .mockResolvedValueOnce([]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx, 'true');

    const connections = result.providers.flatMap((group) =>
      group.connections.map((c) => [c.id, c.removed_at ?? null]),
    );
    expect(connections).toEqual([
      ['live-row', null],
      ['gone-row', new Date('2026-12-20 10:00:00').toISOString()],
      ['lab-row', new Date('2026-12-22 10:00:00').toISOString()],
    ]);
    expect(result.providers.find((g) => g.provider === 'custom:lab-id')!.display_name).toBe('Lab');
    expect(providerRepo.find).toHaveBeenNthCalledWith(2, {
      where: { tenant_id: 'tenant-1', removed_at: Not(IsNull()) },
    });

    // A tenant with no removed connection runs no history query.
    const plain = await controller.listProviders(ctx, 'true');
    expect(plain.providers.flatMap((g) => g.connections.map((c) => c.id))).toEqual(['live-row']);
    expect(providerRepo.query).toHaveBeenCalledTimes(3);
  });

  it('returns empty providers when ctx has no tenant (fresh account)', async () => {
    const providerRepo = { find: jest.fn() };
    const customProviderService = { list: jest.fn() };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      customProviderService as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders({ tenantId: null, userId: 'user-1' });

    expect(providerRepo.find).not.toHaveBeenCalled();
    expect(customProviderService.list).not.toHaveBeenCalled();
    expect(result.providers).toEqual([]);
    expect(result.model_counts).toEqual({});
  });

  it('groups providers by provider+auth_type key', async () => {
    const providerRepo = {
      find: jest.fn().mockResolvedValue([
        {
          ...makeProvider('p1', 'Key1'),
          provider: 'anthropic',
          auth_type: 'api_key',
          cached_models: [],
        },
        {
          ...makeProvider('p2', 'Key2'),
          provider: 'openai',
          auth_type: 'api_key',
          cached_models: [],
        },
        {
          ...makeProvider('p3', 'OpenAI Sub'),
          provider: 'openai',
          auth_type: 'subscription',
          cached_models: [],
        },
      ]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers).toHaveLength(3);
    expect(
      result.providers.map(
        (p: { provider: string; auth_type: string }) => `${p.provider}::${p.auth_type}`,
      ),
    ).toEqual(
      expect.arrayContaining(['anthropic::api_key', 'openai::api_key', 'openai::subscription']),
    );
  });

  it('reports total_models as the max cached_models length across keys in a group', async () => {
    const providerRepo = {
      find: jest.fn().mockResolvedValue([
        { ...makeProvider('p1', 'Default'), cached_models: [{ id: 'a' }] as never },
        {
          ...makeProvider('p2', 'Second'),
          cached_models: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never,
        },
      ]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers[0].total_models).toBe(3);
    expect(result.providers[0].connection_count).toBe(2);
  });

  it('treats a non-array cached_models as zero models', async () => {
    const providerRepo = {
      find: jest
        .fn()
        .mockResolvedValue([{ ...makeProvider('p1', 'Default'), cached_models: null as never }]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers[0].total_models).toBe(0);
    expect(result.providers[0].connections[0].cached_model_count).toBe(0);
  });

  it('counts the models entered on a custom provider', async () => {
    const providerRepo = {
      find: jest.fn().mockResolvedValue([
        { ...makeProvider('c1-row', 'Default'), provider: 'custom:c1', cached_models: null },
        { ...makeProvider('c2-row', 'Default'), provider: 'custom:c2', cached_models: null },
      ]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      {
        list: jest.fn().mockResolvedValue([
          { id: 'c1', name: 'Groq', models: [{ model_name: 'a' }, { model_name: 'b' }] },
          { id: 'c2', name: 'Empty', models: [] },
        ]),
      } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers).toMatchObject([
      { display_name: 'Groq', total_models: 2, connections: [{ cached_model_count: 2 }] },
      { display_name: 'Empty', total_models: 0, connections: [{ cached_model_count: 0 }] },
    ]);
  });

  it('returns model_counts from pricing cache', async () => {
    const providerRepo = { find: jest.fn().mockResolvedValue([]) };
    const controller = new TenantProvidersController(
      providerRepo as never,
      {
        getAll: jest.fn().mockReturnValue([
          { provider: 'OpenAI', model_name: 'gpt-4o' },
          { provider: 'OpenAI', model_name: 'gpt-4o-mini' },
          { provider: 'Anthropic', model_name: 'claude-3-5-sonnet' },
          // Pricing rows with no provider are skipped.
          { provider: null, model_name: 'mystery' },
        ]),
      } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.model_counts).toEqual({ openai: 2, anthropic: 1 });
  });

  it('counts the models in use and the new ones', async () => {
    const chosen = (models: string[], known: string[]) => ({ models, initial: null, known });
    const rows = [
      {
        ...makeProvider('p1', 'Work'),
        cached_models: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
        model_selection: chosen(['a'], ['a', 'b']),
      },
      {
        ...makeProvider('p2', 'Gateway'),
        provider: 'custom:u-9',
        model_selection: chosen(['custom:u-9/x'], ['custom:u-9/x', 'custom:u-9/y']),
      },
      makeProvider('p3', 'All'),
    ];
    const custom = { id: 'u-9', name: 'MyLLM', models: [{ model_name: 'x' }, { model_name: 'y' }] };
    const controller = new TenantProvidersController(
      { find: jest.fn().mockResolvedValue(rows) } as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([custom]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );
    const { providers } = await controller.listProviders(ctx);
    const counts = providers.flatMap((group) =>
      group.connections.map((c) => [
        c.id,
        c.cached_model_count,
        c.active_model_count,
        c.new_model_count,
      ]),
    );
    expect(counts).toEqual([
      ['p1', 3, 1, 1],
      ['p3', 1, 1, 0],
      ['p2', 2, 1, 0],
    ]);
  });

  it('resolves display_name for custom provider groups', async () => {
    const providerRepo = {
      find: jest
        .fn()
        .mockResolvedValue([{ ...makeProvider('p1', 'Default'), provider: 'custom:u-9' }]),
    };
    const customProviderService = {
      list: jest.fn().mockResolvedValue([{ id: 'u-9', name: 'MyLLM' }]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      customProviderService as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(customProviderService.list).toHaveBeenCalledWith('tenant-1');
    expect(result.providers[0]).toMatchObject({
      provider: 'custom:u-9',
      display_name: 'MyLLM',
    });
  });

  it('returns null display_name for built-in groups and deleted custom providers', async () => {
    const providerRepo = {
      find: jest
        .fn()
        .mockResolvedValue([
          makeProvider('p1', 'Default'),
          { ...makeProvider('p2', 'Gone'), provider: 'custom:gone' },
        ]),
    };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      { list: jest.fn().mockResolvedValue([]) } as never,
      {} as never,
      storedModels as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(
      result.providers.find((p: { provider: string }) => p.provider === 'openai')!.display_name,
    ).toBeNull();
    expect(
      result.providers.find((p: { provider: string }) => p.provider === 'custom:gone')!
        .display_name,
    ).toBeNull();
  });
});

describe('TenantProvidersController mutations (no harness required)', () => {
  const ctx: TenantContext = { tenantId: 'tenant-1', userId: 'user-1' };

  const setup = () => {
    const providerService = {
      removeProvider: jest.fn().mockResolvedValue({ notifications: [] }),
      renameKey: jest.fn().mockResolvedValue({
        id: 'p1',
        provider: 'openai',
        auth_type: 'api_key',
        label: 'Renamed',
        priority: 0,
      }),
      listOwnedAgentIds: jest.fn().mockResolvedValue(['agent-a', 'agent-b']),
    };
    const discoveryService = { discoverAllForAgent: jest.fn().mockResolvedValue(undefined) };
    const routingCache = { invalidateAgent: jest.fn(), invalidateTenant: jest.fn() };
    const cacheManager = { clear: jest.fn().mockResolvedValue(undefined) };
    const controller = new TenantProvidersController(
      {} as never,
      {} as never,
      {} as never,
      providerService as never,
      discoveryService as never,
      routingCache as never,
      cacheManager as never,
    );
    return { controller, providerService, discoveryService, routingCache, cacheManager };
  };

  const expectTenantInvalidated = (routingCache: {
    invalidateAgent: jest.Mock;
    invalidateTenant: jest.Mock;
  }) => {
    expect(routingCache.invalidateAgent).toHaveBeenCalledWith('agent-a');
    expect(routingCache.invalidateAgent).toHaveBeenCalledWith('agent-b');
    expect(routingCache.invalidateTenant).toHaveBeenCalledWith('tenant-1');
  };

  it('removes a provider at tenant scope without an agent', async () => {
    const { controller, providerService, routingCache, cacheManager } = setup();

    const result = await controller.removeProvider(
      ctx,
      { provider: 'openai' },
      { authType: 'api_key', label: 'Default' },
    );

    expect(providerService.removeProvider).toHaveBeenCalledWith(
      null,
      'tenant-1',
      'openai',
      'api_key',
      'Default',
    );
    expectTenantInvalidated(routingCache);
    expect(cacheManager.clear).toHaveBeenCalled();
    expect(result).toEqual({ ok: true, notifications: [] });
  });

  it('renames a key at tenant scope, defaulting authType to api_key', async () => {
    const { controller, providerService, routingCache } = setup();

    const result = await controller.renameProviderKey(
      ctx,
      { provider: 'openai', label: 'Default' },
      { newLabel: 'Renamed' },
    );

    expect(providerService.renameKey).toHaveBeenCalledWith(
      null,
      'tenant-1',
      'openai',
      'api_key',
      'Default',
      'Renamed',
    );
    expectTenantInvalidated(routingCache);
    expect(result).toEqual({
      id: 'p1',
      provider: 'openai',
      auth_type: 'api_key',
      label: 'Renamed',
      priority: 0,
    });
  });

  it('passes an explicit authType through on rename', async () => {
    const { controller, providerService } = setup();

    await controller.renameProviderKey(
      ctx,
      { provider: 'anthropic', label: 'Default' },
      { newLabel: 'Work', authType: 'subscription' },
    );

    expect(providerService.renameKey).toHaveBeenCalledWith(
      null,
      'tenant-1',
      'anthropic',
      'subscription',
      'Default',
      'Work',
    );
  });

  it('refreshes every connection for the tenant', async () => {
    const { controller, discoveryService, routingCache } = setup();

    const result = await controller.refreshModels(ctx);

    expect(discoveryService.discoverAllForAgent).toHaveBeenCalledWith('tenant-1', {
      forceRefresh: true,
    });
    expectTenantInvalidated(routingCache);
    expect(result).toEqual({ ok: true });
  });

  it('answers 404 when the caller has no tenant yet', async () => {
    const { controller, providerService, discoveryService } = setup();
    const noTenant: TenantContext = { tenantId: null, userId: 'user-1' } as never;

    await expect(controller.refreshModels(noTenant)).rejects.toThrow('Provider not found');
    await expect(controller.removeProvider(noTenant, { provider: 'openai' }, {})).rejects.toThrow(
      'Provider not found',
    );
    await expect(
      controller.renameProviderKey(noTenant, { provider: 'openai', label: 'a' }, { newLabel: 'b' }),
    ).rejects.toThrow('Provider not found');
    expect(providerService.removeProvider).not.toHaveBeenCalled();
    expect(providerService.renameKey).not.toHaveBeenCalled();
    expect(discoveryService.discoverAllForAgent).not.toHaveBeenCalled();
  });
});
