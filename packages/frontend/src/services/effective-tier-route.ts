import type { ModelRoute } from './api.js';

interface PrimaryRouteSlots {
  override_route?: ModelRoute | null;
  auto_assigned_route?: ModelRoute | null;
}

/**
 * The primary route a tier really routes to: the model picked by hand, else
 * the route an older version assigned automatically. The gateway reads them in
 * this order (`effectiveRoute` in the backend's route-helpers.ts), so the
 * dashboard must too, or a key routes to a model its Routing page does not show.
 */
export function effectiveTierRoute(tier: PrimaryRouteSlots | undefined): ModelRoute | null {
  return tier?.override_route ?? tier?.auto_assigned_route ?? null;
}
