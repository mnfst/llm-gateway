import type { AuthType, ModelRoute } from 'manifest-shared';
import type { DiscoveredModel } from '../../model-discovery/model-fetcher';
import {
  describeUnresolvedFallback,
  resolveModelRoute,
} from '../../routing/routing-core/resolve-model-route';

/**
 * The routes `manifest_agent_configure` stores as fallbacks, worked out before
 * it writes anything. A model the named provider offers stays on that provider,
 * and on the named connection. Any other model must belong to one connected
 * provider. A fallback the named connection does not apply to keeps the one it
 * is already stored with.
 */
export function resolveFallbackChain(
  names: readonly string[],
  available: readonly DiscoveredModel[],
  scope: { provider: string; authType: AuthType; connection?: string },
  stored: readonly ModelRoute[],
): ModelRoute[] {
  const pool = [...stored];
  const takeStored = (same: (route: ModelRoute) => boolean): ModelRoute | undefined => {
    const index = pool.findIndex(same);
    return index >= 0 ? pool.splice(index, 1)[0] : undefined;
  };

  const keepStored = (route: ModelRoute): ModelRoute =>
    takeStored(
      (s) =>
        s.provider === route.provider && s.authType === route.authType && s.model === route.model,
    ) ?? route;

  return names.map((name) => {
    for (const authType of [scope.authType, undefined]) {
      const resolution = resolveModelRoute(name, available, {
        provider: scope.provider,
        authType,
        keyLabel: scope.connection,
      });
      if (resolution.ok) return scope.connection ? resolution.route : keepStored(resolution.route);
    }
    const kept = takeStored((s) => s.model === name);
    if (kept) return kept;
    const resolution = resolveModelRoute(name, available);
    if (!resolution.ok) throw new Error(describeUnresolvedFallback(name));
    return keepStored(resolution.route);
  });
}
