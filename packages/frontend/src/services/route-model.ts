import type { ModelRoute, StoreOffer } from 'manifest-shared';
import {
  clearFallbacks,
  getTierAssignments,
  overrideTier,
  resetTier,
  setFallbacks,
  type TierAssignment,
} from './api/routing.js';

/** The tier every key routes with. */
export const DEFAULT_TIER = 'default';
/** As many fallbacks as the Routing page lets a tier hold. */
export const FALLBACKS_PER_TIER = 5;

export type RouteRole = 'main' | 'fallback';

export function offerRoute(offer: StoreOffer): ModelRoute {
  return { provider: offer.provider, authType: offer.auth_type, model: offer.model };
}

/** The default tier of a key, as its routing holds it now. */
export async function defaultTier(agent: string): Promise<TierAssignment | undefined> {
  const tiers = await getTierAssignments(agent);
  return tiers.find(({ tier }) => tier === DEFAULT_TIER);
}

/** The model a tier sends its requests to first: the one chosen, or the one picked for it. */
export function mainRoute(tier: TierAssignment | undefined): ModelRoute | null {
  return tier?.override_route ?? tier?.auto_assigned_route ?? null;
}

/**
 * Makes the model the main model of the key, or its last fallback, and answers
 * what puts the routing back as it was.
 */
export async function addToKey(
  agent: string,
  route: ModelRoute,
  role: RouteRole,
): Promise<() => Promise<unknown>> {
  const tier = await defaultTier(agent);
  if (role === 'main') {
    const before = tier?.override_route ?? null;
    await overrideTier(agent, DEFAULT_TIER, route.model, route.provider, route.authType);
    return () =>
      before
        ? overrideTier(
            agent,
            DEFAULT_TIER,
            before.model,
            before.provider,
            before.authType,
            before.keyLabel ?? undefined,
          )
        : resetTier(agent, DEFAULT_TIER);
  }
  const before = tier?.fallback_routes ?? [];
  const next = [...before, route];
  await setFallbacks(
    agent,
    DEFAULT_TIER,
    next.map(({ model }) => model),
    next,
  );
  return () =>
    before.length > 0
      ? setFallbacks(
          agent,
          DEFAULT_TIER,
          before.map(({ model }) => model),
          before,
        )
      : clearFallbacks(agent, DEFAULT_TIER);
}
