import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { ModelRoute } from 'manifest-shared';
import { ResolveService } from '../resolve.service';
import type { Agent } from '../../../entities/agent.entity';
import type { HeaderTier } from '../../../entities/header-tier.entity';
import type { TierService } from '../../routing-core/tier.service';
import type { ProviderKeyService } from '../../routing-core/provider-key.service';
import type { RoutingCacheService } from '../../routing-core/routing-cache.service';
import type { SpecificityService } from '../../routing-core/specificity.service';
import type { SpecificityPenaltyService } from '../../routing-core/specificity-penalty.service';
import type { HeaderTierService } from '../../header-tiers/header-tier.service';
import type { ModelPricingCacheService } from '../../../model-prices/model-pricing-cache.service';
import type { ModelDiscoveryService } from '../../../model-discovery/model-discovery.service';

const route = (provider: string, authType: ModelRoute['authType'], model: string): ModelRoute => ({
  provider,
  authType,
  model,
});

const headerTierFixture = (overrides: Partial<HeaderTier> = {}): HeaderTier =>
  ({
    id: 'h1',
    name: 'Premium',
    header_key: 'x-tier',
    header_value: 'gold',
    enabled: true,
    badge_color: 'red',
    override_route: route('openai', 'api_key', 'gpt-4o'),
    fallback_routes: null,
    ...overrides,
  }) as unknown as HeaderTier;

// A key with a saved workflow is routed by its If steps: a model step names the custom
// tier, and the request gets what a header match on that tier would have given it.
describe('ResolveService: the route of a custom tier chosen by the workflow of the key', () => {
  let providerKeyService: { isRouteAvailable: jest.Mock; [method: string]: jest.Mock };
  let headerTierService: { list: jest.Mock };
  let warnSpy: jest.SpyInstance;
  let svc: ResolveService;

  beforeEach(() => {
    providerKeyService = {
      isRouteAvailable: jest.fn().mockResolvedValue(true),
      getAuthType: jest.fn().mockResolvedValue('api_key'),
      getDefaultKeyLabel: jest.fn().mockResolvedValue(undefined),
    };
    headerTierService = { list: jest.fn().mockResolvedValue([]) };
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    svc = new ResolveService(
      {} as TierService,
      providerKeyService as unknown as ProviderKeyService,
      {} as SpecificityService,
      {} as ModelPricingCacheService,
      {} as ModelDiscoveryService,
      {} as SpecificityPenaltyService,
      headerTierService as unknown as HeaderTierService,
      {} as Repository<Agent>,
      {
        addInvalidationListener: jest.fn(),
        addTenantInvalidationListener: jest.fn(),
      } as unknown as RoutingCacheService,
    );
  });
  afterEach(() => warnSpy.mockRestore());

  it('answers exactly what a header match on that tier answers', async () => {
    const tier = headerTierFixture({
      fallback_routes: [route('anthropic', 'api_key', 'claude-sonnet')],
    });
    const other = headerTierFixture({ id: 'other', header_value: 'silver' });
    headerTierService.list.mockResolvedValue([other, tier]);

    const byId = await svc.resolveHeaderTierById('agent-1', 'user-1', 'h1');
    const byHeader = await svc.resolveHeaderTier('agent-1', 'user-1', { 'x-tier': 'gold' });

    expect(byId).toMatchObject({
      route: route('openai', 'api_key', 'gpt-4o'),
      fallback_routes: [route('anthropic', 'api_key', 'claude-sonnet')],
      reason: 'header-match',
      header_tier_id: 'h1',
      header_tier_name: 'Premium',
      header_tier_color: 'red',
    });
    expect(byId).toEqual(byHeader);
  });

  // The workflow decides which tier is used; the switch of the tier row only follows it.
  // A row read before the two are in step must not drop the request to another route.
  it('uses the tier whatever its own switch says', async () => {
    headerTierService.list.mockResolvedValue([headerTierFixture({ enabled: false })]);

    const result = await svc.resolveHeaderTierById('agent-1', 'user-1', 'h1');

    expect(result?.route).toEqual(route('openai', 'api_key', 'gpt-4o'));
    expect(await svc.resolveHeaderTier('agent-1', 'user-1', { 'x-tier': 'gold' })).toBeNull();
  });

  it('answers null, and says so in the log, when the key no longer has the tier', async () => {
    headerTierService.list.mockResolvedValue([headerTierFixture()]);

    expect(await svc.resolveHeaderTierById('agent-1', 'user-1', 'deleted')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      'Custom tier deleted of agent=agent-1 is gone: using its routing',
    );
    expect(providerKeyService.isRouteAvailable).not.toHaveBeenCalled();
  });

  it('answers null for a tier that has no model yet', async () => {
    headerTierService.list.mockResolvedValue([headerTierFixture({ override_route: null })]);

    expect(await svc.resolveHeaderTierById('agent-1', 'user-1', 'h1')).toBeNull();
  });

  it('moves to the first fallback of the tier that is available', async () => {
    const spare = route('anthropic', 'api_key', 'claude-sonnet');
    headerTierService.list.mockResolvedValue([headerTierFixture({ fallback_routes: [spare] })]);
    providerKeyService.isRouteAvailable.mockImplementation(
      async (_tenant, candidate) => (candidate as ModelRoute).model === spare.model,
    );

    const result = await svc.resolveHeaderTierById('agent-1', 'user-1', 'h1');

    expect(result).toMatchObject({ route: spare, fallback_routes: null, header_tier_id: 'h1' });
  });

  it('answers null when no route of the tier is available', async () => {
    headerTierService.list.mockResolvedValue([headerTierFixture()]);
    providerKeyService.isRouteAvailable.mockResolvedValue(false);

    expect(await svc.resolveHeaderTierById('agent-1', 'user-1', 'h1')).toBeNull();
  });
});
