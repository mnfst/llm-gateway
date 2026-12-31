import { Logger } from '@nestjs/common';
import type { ModelRoute } from 'manifest-shared';
import { In, IsNull, type Repository } from 'typeorm';
import type { Agent } from '../entities/agent.entity';
import type { HeaderTier } from '../entities/header-tier.entity';
import type { SpecificityAssignment } from '../entities/specificity-assignment.entity';
import type { TierAssignment } from '../entities/tier-assignment.entity';
import type { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { RouteUsagesService } from '../routing/routing-core/route-usages.service';
import { CATALOG_FIXTURE_TEXT, FIXTURE_NOW } from './catalog-fixture.spec';
import { ModelDeprecationCatalogService } from './model-deprecation-catalog.service';
import { ModelDeprecationsService } from './model-deprecations.service';

const route = (provider: string, model: string): ModelRoute => ({
  provider,
  authType: 'api_key',
  model,
});

const AGENTS = [
  { id: 'a1', name: 'alpha', display_name: 'Alpha Bot', complexity_routing_enabled: false },
  { id: 'a2', name: 'beta', display_name: '  ', complexity_routing_enabled: true },
];

describe('ModelDeprecationsService', () => {
  let agentRepo: { find: jest.Mock };
  let tierRepo: { find: jest.Mock };
  let specificityRepo: { find: jest.Mock };
  let headerTierRepo: { find: jest.Mock };
  let discovery: { getModelsForAgent: jest.Mock };
  let catalog: ModelDeprecationCatalogService;
  let service: ModelDeprecationsService;

  async function loadCatalog(): Promise<void> {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(CATALOG_FIXTURE_TEXT));
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await catalog.refreshCatalog();
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: FIXTURE_NOW });
    agentRepo = { find: jest.fn().mockResolvedValue(AGENTS) };
    tierRepo = { find: jest.fn().mockResolvedValue([]) };
    specificityRepo = { find: jest.fn().mockResolvedValue([]) };
    headerTierRepo = { find: jest.fn().mockResolvedValue([]) };
    discovery = { getModelsForAgent: jest.fn().mockResolvedValue([]) };
    catalog = new ModelDeprecationCatalogService();
    service = new ModelDeprecationsService(
      new RouteUsagesService(
        agentRepo as unknown as Repository<Agent>,
        tierRepo as unknown as Repository<TierAssignment>,
        specificityRepo as unknown as Repository<SpecificityAssignment>,
        headerTierRepo as unknown as Repository<HeaderTier>,
      ),
      discovery as unknown as ModelDiscoveryService,
      catalog,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('answers empty without a query when no catalogue is loaded', async () => {
    await expect(service.getForTenant('t1')).resolves.toEqual({ items: [], routed: [] });

    expect(agentRepo.find).not.toHaveBeenCalled();
    expect(discovery.getModelsForAgent).not.toHaveBeenCalled();
  });

  it('answers empty without a query for a user that has no tenant yet', async () => {
    await loadCatalog();

    await expect(service.getForTenant(null)).resolves.toEqual({ items: [], routed: [] });

    expect(agentRepo.find).not.toHaveBeenCalled();
  });

  it('scopes every query to the tenant and its own agents', async () => {
    await loadCatalog();

    await service.getForTenant('t1');

    expect(agentRepo.find).toHaveBeenCalledWith({
      where: { tenant_id: 't1', deleted_at: IsNull(), is_playground: false },
      select: [
        'id',
        'name',
        'display_name',
        'agent_platform',
        'complexity_routing_enabled',
        'allowed_models',
      ],
      order: { name: 'ASC' },
    });
    expect(tierRepo.find).toHaveBeenCalledWith({ where: { agent_id: In(['a1', 'a2']) } });
    expect(specificityRepo.find).toHaveBeenCalledWith({ where: { agent_id: In(['a1', 'a2']) } });
    expect(headerTierRepo.find).toHaveBeenCalledWith({
      where: { tenant_id: 't1', agent_id: In(['a1', 'a2']) },
      order: { sort_order: 'ASC' },
    });
    expect(discovery.getModelsForAgent).toHaveBeenCalledWith('t1');
  });

  it('skips the routing rule queries for a tenant without agents', async () => {
    await loadCatalog();
    agentRepo.find.mockResolvedValue([]);
    discovery.getModelsForAgent.mockResolvedValue([{ provider: 'openai', id: 'gpt-4o' }]);

    const result = await service.getForTenant('t1');

    expect(tierRepo.find).not.toHaveBeenCalled();
    expect(result.routed).toEqual([]);
    expect(result.items).toEqual([
      expect.objectContaining({ provider: 'openai', model: 'gpt-4o', level: 'imminent' }),
    ]);
  });

  it('lists deprecated models from routes and from the models the tenant can pick', async () => {
    await loadCatalog();
    tierRepo.find.mockResolvedValue([
      {
        agent_id: 'a1',
        tier: 'default',
        override_route: route('openai', 'gpt-4o'),
        fallback_routes: [
          route('anthropic', 'claude-sonnet-4-5-20250929'),
          route('openai', 'gpt-5.1'),
        ],
      },
    ]);
    discovery.getModelsForAgent.mockResolvedValue([
      { provider: 'OpenAI', id: 'gpt-4o' },
      { provider: 'gemini', id: 'gemini-2.0-flash' },
      { provider: 'openai', id: 'gpt-5.1' },
      { provider: 'custom:1', id: 'custom:1/gpt-4o' },
    ]);

    const result = await service.getForTenant('t1');

    expect(result.items.map((i) => [i.provider, i.model, i.level])).toEqual([
      ['openai', 'gpt-4o', 'imminent'],
      ['anthropic', 'claude-sonnet-4-5-20250929', 'retired'],
      ['gemini', 'gemini-2.0-flash', 'redirected'],
    ]);
    expect(result.items[0]).toEqual({
      provider: 'openai',
      model: 'gpt-4o',
      level: 'imminent',
      outcome: 'fails',
      shutdown_on: '2026-12-09',
      announced_on: '2026-06-01',
      days_until_shutdown: 12,
      replacement: 'Move to gpt-5.1, recommended by OpenAI.',
      url: 'https://manifest.build/models/openai/gpt-4o/',
      provider_name: 'OpenAI',
    });
  });

  it('reports each live place a deprecated model is routed from', async () => {
    await loadCatalog();
    tierRepo.find.mockResolvedValue([
      {
        agent_id: 'a2',
        tier: 'standard',
        override_route: route('openai', 'gpt-4o'),
        fallback_routes: null,
      },
      {
        agent_id: 'a1',
        tier: 'default',
        override_route: route('openai', 'gpt-5.1'),
        fallback_routes: [route('openai', 'gpt-4o')],
      },
    ]);
    specificityRepo.find.mockResolvedValue([
      {
        agent_id: 'a2',
        category: 'coding',
        is_active: true,
        override_route: route('anthropic', 'claude-sonnet-4-5-20250929'),
        fallback_routes: null,
      },
    ]);
    headerTierRepo.find.mockResolvedValue([
      {
        agent_id: 'a1',
        name: 'Premium',
        enabled: true,
        override_route: route('openai', 'gpt-4o'),
        fallback_routes: null,
      },
    ]);

    const { routed } = await service.getForTenant('t1');

    expect(
      routed.map((r) => [r.agent, r.agent_display_name, r.where, r.where_name, r.role, r.model]),
    ).toEqual([
      ['alpha', 'Alpha Bot', 'tier', 'default', 'fallback', 'gpt-4o'],
      ['alpha', 'Alpha Bot', 'header', 'Premium', 'primary', 'gpt-4o'],
      ['beta', 'beta', 'tier', 'standard', 'primary', 'gpt-4o'],
      ['beta', 'beta', 'specificity', 'coding', 'primary', 'claude-sonnet-4-5-20250929'],
    ]);
    expect(routed[0]).toMatchObject({
      provider: 'openai',
      level: 'imminent',
      days_until_shutdown: 12,
    });
  });

  it('keeps rules that do not route out of "routed" but still tags their models', async () => {
    await loadCatalog();
    tierRepo.find.mockResolvedValue([
      // alpha has complexity routing off, so its standard tier is not used.
      {
        agent_id: 'a1',
        tier: 'standard',
        override_route: route('openai', 'gpt-4o'),
        fallback_routes: null,
      },
    ]);
    headerTierRepo.find.mockResolvedValue([
      {
        agent_id: 'a1',
        name: 'Off',
        enabled: false,
        override_route: route('anthropic', 'claude-sonnet-4-5-20250929'),
        fallback_routes: null,
      },
      // A row of an agent the tenant query did not return is never reported.
      {
        agent_id: 'stranger',
        name: 'X',
        enabled: true,
        override_route: route('openai', 'gpt-4o'),
        fallback_routes: null,
      },
    ]);

    const result = await service.getForTenant('t1');

    expect(result.routed).toEqual([]);
    expect(result.items.map((i) => i.model)).toEqual(['gpt-4o', 'claude-sonnet-4-5-20250929']);
  });

  it('looks each distinct model up once, all against the same instant', async () => {
    await loadCatalog();
    const find = jest.spyOn(catalog, 'find');
    tierRepo.find.mockResolvedValue([
      {
        agent_id: 'a1',
        tier: 'default',
        override_route: route('openai', 'gpt-4o'),
        fallback_routes: [
          route('openai', 'gpt-4o'),
          route('openai', 'gpt-5.1'),
          route('openai', 'gpt-5.1'),
        ],
      },
    ]);
    discovery.getModelsForAgent.mockResolvedValue([{ provider: 'OPENAI', id: 'gpt-4o' }]);

    const result = await service.getForTenant('t1');

    expect(find).toHaveBeenCalledTimes(2);
    expect(find.mock.calls[0][2]).toBe(find.mock.calls[1][2]);
    expect(result.items).toHaveLength(1);
    expect(result.routed).toHaveLength(2);
  });
});
