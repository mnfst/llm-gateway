import {
  DEFAULT_TIER_SLOT,
  modelParamsScopeForHeaderTier,
  modelParamsScopeForSpecificity,
  modelParamsScopeForTier,
  TIER_SLOTS,
  type AllowedModel,
  type ModelRoute,
  type RoutePlace,
  type RouteRole,
} from 'manifest-shared';
import type { HeaderTier } from '../../entities/header-tier.entity';
import type { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import type { TierAssignment } from '../../entities/tier-assignment.entity';
import { effectiveRoute, readFallbackRoutes, readOverrideRoute } from './route-helpers';

/** The agent fields a list of model usages needs. */
export interface RoutedAgent {
  id: string;
  name: string;
  display_name: string | null;
  agent_platform: string | null;
  complexity_routing_enabled: boolean;
  allowed_models: AllowedModel[] | null;
}

/** One model held by one routing rule of one agent. */
export interface RouteUsage {
  agentId: string;
  where: RoutePlace;
  whereName: string;
  role: RouteRole;
  /** Where the parameters of the rule are saved. */
  scopeKey: string;
  /** 0 for the primary model, then the rank of the fallback. */
  position: number;
  /** False when the rule exists but the proxy does not currently route through it. */
  live: boolean;
  route: ModelRoute;
}

type UsagePlace = Pick<RouteUsage, 'agentId' | 'where' | 'whereName' | 'live' | 'scopeKey'>;

/** Default tier first, then the scoring tiers in their usual order. */
const TIER_ORDER: readonly string[] = [
  DEFAULT_TIER_SLOT,
  ...TIER_SLOTS.filter((slot) => slot !== DEFAULT_TIER_SLOT),
];

/**
 * The primary and fallbacks of one rule. `fallbacksNeedPrimary` is for rules the
 * proxy skips entirely while they have no primary model, which leaves their
 * fallbacks configured but unused.
 */
function usagesAt(
  place: UsagePlace,
  primary: ModelRoute | null,
  fallbacks: ModelRoute[] | null,
  fallbacksNeedPrimary: boolean,
): RouteUsage[] {
  const usages: RouteUsage[] = [];
  if (primary) {
    usages.push({ ...place, role: 'primary', position: 0, route: primary });
  }
  const fallbacksLive = place.live && (primary !== null || !fallbacksNeedPrimary);
  for (const [index, route] of (fallbacks ?? []).entries()) {
    usages.push({
      ...place,
      live: fallbacksLive,
      role: 'fallback',
      position: index + 1,
      route,
    });
  }
  return usages;
}

/**
 * Tier rows as usages. An agent routes through the `default` tier, or through
 * the scoring tiers once complexity routing is on, never both (see
 * `ResolveService.resolveLazy`).
 */
export function tierUsages(
  rows: TierAssignment[],
  agents: ReadonlyMap<string, RoutedAgent>,
): RouteUsage[] {
  const rank = (row: TierAssignment) => {
    const index = TIER_ORDER.indexOf(row.tier);
    return index === -1 ? TIER_ORDER.length : index;
  };
  return [...rows]
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((row) => {
      const complexityOn = agents.get(row.agent_id)?.complexity_routing_enabled === true;
      const place: UsagePlace = {
        agentId: row.agent_id,
        where: 'tier',
        whereName: row.tier,
        scopeKey: modelParamsScopeForTier(row.tier),
        live: complexityOn ? row.tier !== DEFAULT_TIER_SLOT : row.tier === DEFAULT_TIER_SLOT,
      };
      return usagesAt(place, effectiveRoute(row), readFallbackRoutes(row), false);
    });
}

/**
 * Specificity rows route only when active, with their own model picked, on an
 * agent that has complexity routing on.
 */
export function specificityUsages(
  rows: SpecificityAssignment[],
  agents: ReadonlyMap<string, RoutedAgent>,
): RouteUsage[] {
  return rows.flatMap((row) => {
    const complexityOn = agents.get(row.agent_id)?.complexity_routing_enabled === true;
    const place: UsagePlace = {
      agentId: row.agent_id,
      where: 'specificity',
      whereName: row.category,
      scopeKey: modelParamsScopeForSpecificity(row.category),
      live: row.is_active === true && complexityOn,
    };
    return usagesAt(place, readOverrideRoute(row), readFallbackRoutes(row), true);
  });
}

/** Header tiers route while they are enabled and have a model picked. */
export function headerTierUsages(rows: HeaderTier[]): RouteUsage[] {
  return rows.flatMap((row) => {
    const place: UsagePlace = {
      agentId: row.agent_id,
      where: 'header',
      whereName: row.name,
      scopeKey: modelParamsScopeForHeaderTier(row.id),
      live: row.enabled !== false,
    };
    return usagesAt(place, readOverrideRoute(row), readFallbackRoutes(row), true);
  });
}
