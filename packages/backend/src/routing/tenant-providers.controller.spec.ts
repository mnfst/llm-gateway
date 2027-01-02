import { TenantProvidersController } from './tenant-providers.controller';
import type { TenantContext } from '../common/decorators/tenant-context.decorator';
import type { TenantProvider } from '../entities/tenant-provider.entity';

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
      credentials_failed_at: null,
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

  describe('subscription connections whose sign-in stopped working', () => {
    const rows = [
      {
        id: 'conn-1',
        provider: 'openai',
        label: 'Default',
        credentials_failed_at: new Date('2027-01-02T10:00:00.000Z'),
      },
      {
        id: 'conn-2',
        provider: 'ollama',
        label: 'Default',
        credentials_failed_at: new Date('2027-01-02T11:00:00.000Z'),
      },
    ];
    const getMany = jest.fn();
    const qb: Record<string, jest.Mock> = { getMany };
    for (const name of ['select', 'where', 'andWhere', 'orderBy', 'addOrderBy']) {
      qb[name] = jest.fn().mockReturnValue(qb);
    }
    const createQueryBuilder = jest.fn().mockReturnValue(qb);
    const controller = new TenantProvidersController(
      { createQueryBuilder } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    beforeEach(() => {
      jest.clearAllMocks();
      for (const name of ['select', 'where', 'andWhere', 'orderBy', 'addOrderBy']) {
        qb[name].mockReturnValue(qb);
      }
      getMany.mockResolvedValue(rows);
    });

    it('lists them for the tenant, without the providers this deployment cannot use', async () => {
      await expect(controller.listBrokenSubscriptionConnections(ctx)).resolves.toEqual({
        connections: [
          {
            id: 'conn-1',
            provider: 'openai',
            label: 'Default',
            failed_at: '2027-01-02T10:00:00.000Z',
          },
        ],
      });
      expect(qb['where']).toHaveBeenCalledWith('tp.tenant_id = :tenantId', {
        tenantId: 'tenant-1',
      });
    });

    it('answers an empty list, without a query, for an account that has no tenant yet', async () => {
      const noTenant = { tenantId: null, userId: 'user-1' } as never as TenantContext;

      await expect(controller.listBrokenSubscriptionConnections(noTenant)).resolves.toEqual({
        connections: [],
      });
      expect(createQueryBuilder).not.toHaveBeenCalled();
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
      {} as never,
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
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(providerRepo.find).toHaveBeenCalledWith({ where: { tenant_id: 'tenant-1' } });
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
      {} as never,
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
      {} as never,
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
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await controller.listProviders(ctx);

    expect(result.providers.map((provider) => provider.provider)).toEqual(['custom:runtime-id']);
  });

  it('returns empty providers when ctx has no tenant (fresh account)', async () => {
    const providerRepo = { find: jest.fn() };
    const customProviderService = { list: jest.fn() };
    const controller = new TenantProvidersController(
      providerRepo as never,
      { getAll: jest.fn().mockReturnValue([]) } as never,
      customProviderService as never,
      {} as never,
      {} as never,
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
      {} as never,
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
      {} as never,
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
      {} as never,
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
      {} as never,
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
      {} as never,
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
      {} as never,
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
