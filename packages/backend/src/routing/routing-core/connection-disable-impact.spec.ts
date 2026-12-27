import { In } from 'typeorm';
import type { ModelRoute } from 'manifest-shared';
import type { TenantProvider } from '../../entities/tenant-provider.entity';
import {
  AgentRoutingRows,
  findRoutesBrokenByDisabling,
  loadAgentConnections,
} from './connection-disable-impact';

function conn(overrides: Partial<TenantProvider>): TenantProvider {
  return {
    id: 'c-default',
    tenant_id: 't1',
    provider: 'gemini',
    auth_type: 'api_key',
    label: 'Default',
    priority: 0,
    is_active: true,
    api_key_encrypted: 'enc',
    cached_models: [],
    ...overrides,
  } as TenantProvider;
}

const DEFAULT_KEY = conn({});
const MINE = conn({ id: 'c-mine', label: 'mine', priority: 1 });

function primary(route: ModelRoute): AgentRoutingRows {
  return {
    tiers: [{ tier: 'default', override_route: route, fallback_routes: null }],
    specificity: [],
    headerTiers: [],
  };
}

const UNLABELED: ModelRoute = { provider: 'gemini', authType: 'api_key', model: 'gemini-pro' };

describe('findRoutesBrokenByDisabling', () => {
  describe('unlabeled route', () => {
    it('is not affected when another enabled key of the provider takes over', () => {
      expect(
        findRoutesBrokenByDisabling(DEFAULT_KEY, [DEFAULT_KEY, MINE], primary(UNLABELED)),
      ).toEqual([]);
    });

    it('is affected when the key is the only one the agent has for the provider', () => {
      expect(findRoutesBrokenByDisabling(MINE, [MINE], primary(UNLABELED))).toEqual([
        { tier: 'default', model: 'gemini-pro', position: 'primary' },
      ]);
    });

    it('is not affected when the key is not one the agent routes through', () => {
      expect(findRoutesBrokenByDisabling(DEFAULT_KEY, [MINE], primary(UNLABELED))).toEqual([]);
    });

    it('matches provider aliases the way runtime key selection does', () => {
      const route = { ...UNLABELED, provider: 'google' };
      expect(findRoutesBrokenByDisabling(MINE, [MINE], primary(route))).toHaveLength(1);
      expect(findRoutesBrokenByDisabling(MINE, [DEFAULT_KEY, MINE], primary(route))).toEqual([]);
    });

    it('lets a key of another auth type take over when the route pins none', () => {
      const route = { provider: 'gemini', model: 'gemini-pro' } as ModelRoute;
      const sub = conn({ id: 'c-sub', auth_type: 'subscription', label: 'Sub' });
      expect(findRoutesBrokenByDisabling(DEFAULT_KEY, [DEFAULT_KEY, sub], primary(route))).toEqual(
        [],
      );
      // A pinned auth type ignores keys of the other type.
      expect(
        findRoutesBrokenByDisabling(DEFAULT_KEY, [DEFAULT_KEY, sub], primary(UNLABELED)),
      ).toHaveLength(1);
    });

    it('does not count a connection runtime could not use as a replacement', () => {
      const keyless = conn({ id: 'c-pending', label: 'pending', api_key_encrypted: null });
      expect(
        findRoutesBrokenByDisabling(DEFAULT_KEY, [DEFAULT_KEY, keyless], primary(UNLABELED)),
      ).toHaveLength(1);

      const unsupportedSub = conn({
        id: 'c-sub',
        provider: 'not-a-subscription-provider',
        auth_type: 'subscription',
      });
      const route = { provider: 'not-a-subscription-provider', model: 'm' } as ModelRoute;
      expect(findRoutesBrokenByDisabling(unsupportedSub, [unsupportedSub], primary(route))).toEqual(
        [],
      );
    });

    it('counts keyless local and custom connections as usable', () => {
      const local = conn({
        id: 'c-ollama',
        provider: 'ollama',
        auth_type: 'local',
        api_key_encrypted: null,
      });
      const ollamaRoute = { provider: 'ollama', authType: 'local', model: 'llama3' } as ModelRoute;
      expect(findRoutesBrokenByDisabling(local, [local], primary(ollamaRoute))).toHaveLength(1);

      const custom = conn({ id: 'c-custom', provider: 'custom:abc', api_key_encrypted: null });
      const customRoute = { provider: 'custom:abc', authType: 'api_key', model: 'm' } as ModelRoute;
      expect(findRoutesBrokenByDisabling(custom, [custom], primary(customRoute))).toHaveLength(1);
    });
  });

  describe('labeled route (unchanged rule)', () => {
    const labeled: ModelRoute = { ...UNLABELED, keyLabel: 'Mine' };

    it('is affected when the label names the key, even if other keys are enabled', () => {
      expect(findRoutesBrokenByDisabling(MINE, [DEFAULT_KEY, MINE], primary(labeled))).toHaveLength(
        1,
      );
    });

    it('is not affected when the label names another key', () => {
      expect(
        findRoutesBrokenByDisabling(DEFAULT_KEY, [DEFAULT_KEY, MINE], primary(labeled)),
      ).toEqual([]);
    });

    it('is not affected when the provider or auth type differs', () => {
      expect(
        findRoutesBrokenByDisabling(MINE, [MINE], primary({ ...labeled, provider: 'openai' })),
      ).toEqual([]);
      expect(
        findRoutesBrokenByDisabling(
          MINE,
          [MINE],
          primary({ ...labeled, authType: 'subscription' }),
        ),
      ).toEqual([]);
    });

    it('matches any label when the key has none', () => {
      const unnamed = conn({ id: 'c-x', label: undefined as unknown as string });
      expect(findRoutesBrokenByDisabling(unnamed, [], primary(labeled))).toHaveLength(1);
    });
  });

  it('matches a provider-less route by the key cached model ids', () => {
    const target = conn({
      cached_models: [{ id: 'gemini-pro' }] as TenantProvider['cached_models'],
    });
    const route = { provider: '', model: 'gemini-pro' } as ModelRoute;
    expect(findRoutesBrokenByDisabling(target, [target, MINE], primary(route))).toHaveLength(1);
    const noModels = conn({ cached_models: null });
    expect(findRoutesBrokenByDisabling(noModels, [noModels], primary(route))).toEqual([]);
  });

  it('scans tiers, specificity and header tiers, primaries and fallbacks', () => {
    const rows: AgentRoutingRows = {
      tiers: [{ tier: 'default', override_route: null, fallback_routes: [UNLABELED] }],
      specificity: [{ category: 'coding', override_route: UNLABELED, fallback_routes: null }],
      headerTiers: [{ name: 'h1', override_route: null, fallback_routes: [UNLABELED] }],
    };
    expect(findRoutesBrokenByDisabling(MINE, [MINE], rows)).toEqual([
      { tier: 'default', model: 'gemini-pro', position: 'fallback 1' },
      { tier: 'coding', model: 'gemini-pro', position: 'primary' },
      { tier: 'h1', model: 'gemini-pro', position: 'fallback 1' },
    ]);
  });
});

describe('loadAgentConnections', () => {
  it('returns no connection without querying them when the agent has none enabled', async () => {
    const enabledRepo = { find: jest.fn().mockResolvedValue([]) };
    const providerRepo = { find: jest.fn() };
    await expect(
      loadAgentConnections(providerRepo as never, enabledRepo as never, 'a1', 't1'),
    ).resolves.toEqual([]);
    expect(providerRepo.find).not.toHaveBeenCalled();
  });

  it('loads the active connections enabled on the agent', async () => {
    const enabledRepo = {
      find: jest
        .fn()
        .mockResolvedValue([{ tenant_provider_id: 'c1' }, { tenant_provider_id: 'c2' }]),
    };
    const providerRepo = { find: jest.fn().mockResolvedValue([DEFAULT_KEY]) };
    await expect(
      loadAgentConnections(providerRepo as never, enabledRepo as never, 'a1', 't1'),
    ).resolves.toEqual([DEFAULT_KEY]);
    expect(enabledRepo.find).toHaveBeenCalledWith({ where: { agent_id: 'a1' } });
    expect(providerRepo.find).toHaveBeenCalledWith({
      where: { tenant_id: 't1', is_active: true, id: In(['c1', 'c2']) },
    });
  });
});
