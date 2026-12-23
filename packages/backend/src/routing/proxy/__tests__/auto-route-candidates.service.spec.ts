import type { ModelRoute } from 'manifest-shared';
import type { SpecificityAssignment } from '../../../entities/specificity-assignment.entity';
import type { TierAssignment } from '../../../entities/tier-assignment.entity';
import { AutoRouteCandidatesService, autoRoutes } from '../auto-route-candidates.service';

const r = (model: string): ModelRoute => ({ provider: 'openai', authType: 'api_key', model });

function tier(
  name: string,
  override: ModelRoute | null,
  fallbacks: ModelRoute[] | null = null,
  auto: ModelRoute | null = null,
): TierAssignment {
  return {
    tier: name,
    override_route: override,
    auto_assigned_route: auto,
    fallback_routes: fallbacks,
  } as unknown as TierAssignment;
}

function category(
  name: string,
  active: boolean,
  override: ModelRoute | null,
  fallbacks: ModelRoute[] | null = null,
): SpecificityAssignment {
  return {
    category: name,
    is_active: active,
    override_route: override,
    fallback_routes: fallbacks,
  } as unknown as SpecificityAssignment;
}

const tiers = [
  tier('default', r('default-primary'), [r('default-fb1'), r('default-fb2')]),
  tier('simple', null, [r('simple-fb')], r('simple-auto')),
  tier('complex', null),
];
const specificity = [
  category('coding', true, r('coding-primary'), [r('coding-fb')]),
  category('trading', false, r('trading-primary')),
  category('web_browsing', true, null, [r('web-fb')]),
  category('email_management', true, r('email-primary')),
];
const models = (routes: ModelRoute[]) => routes.map((route) => route.model);

describe('autoRoutes', () => {
  it('uses the default tier primary and fallbacks when complexity routing is off', () => {
    expect(models(autoRoutes(false, tiers, specificity))).toEqual([
      'default-primary',
      'default-fb1',
      'default-fb2',
    ]);
  });

  it('uses the scoring tiers and active specificity picks when complexity routing is on', () => {
    expect(models(autoRoutes(true, tiers, specificity))).toEqual([
      'simple-auto',
      'simple-fb',
      'coding-primary',
      'coding-fb',
      'email-primary',
    ]);
  });
});

describe('AutoRouteCandidatesService', () => {
  function build(agent: { id: string; complexity_routing_enabled: boolean } | null) {
    const agentRepo = { findOne: jest.fn().mockResolvedValue(agent) };
    const tierService = { getTiers: jest.fn().mockResolvedValue(tiers) };
    const specificityService = { getAssignments: jest.fn().mockResolvedValue(specificity) };
    const service = new AutoRouteCandidatesService(
      agentRepo as never,
      tierService as never,
      specificityService as never,
    );
    return { service, agentRepo, tierService, specificityService };
  }

  it('reads the default tier only, without specificity, when complexity routing is off', async () => {
    const { service, specificityService, tierService } = build({
      id: 'agent-1',
      complexity_routing_enabled: false,
    });
    expect(models(await service.liveRoutes('agent-1'))).toEqual([
      'default-primary',
      'default-fb1',
      'default-fb2',
    ]);
    expect(tierService.getTiers).toHaveBeenCalledWith('agent-1');
    expect(specificityService.getAssignments).not.toHaveBeenCalled();
  });

  it('adds the legacy surfaces when complexity routing is on', async () => {
    const { service, specificityService } = build({
      id: 'agent-1',
      complexity_routing_enabled: true,
    });
    expect(models(await service.liveRoutes('agent-1'))).toContain('coding-primary');
    expect(specificityService.getAssignments).toHaveBeenCalledWith('agent-1');
  });

  it('has no routes for an unknown agent', async () => {
    const { service, tierService } = build(null);
    expect(await service.liveRoutes('missing')).toEqual([]);
    expect(tierService.getTiers).not.toHaveBeenCalled();
  });
});
