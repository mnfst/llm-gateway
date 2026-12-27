import type { AuthType, ModelRoute } from 'manifest-shared';
import type { DiscoveredModel } from '../../model-discovery/model-fetcher';
import {
  describeUnresolvedFallback,
  resolveModelRoute,
} from '../../routing/routing-core/resolve-model-route';

/**
 * The routes `manifest_agent_configure` stores as fallbacks, worked out before
 * it writes anything. A model the named provider offers stays on that provider,
 * and on the named connection. Without a connection, an entry that is already
 * stored keeps its own. Any other model must belong to one connected provider.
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

  return names.map((name) => {
    for (const authType of [scope.authType, undefined]) {
      const resolution = resolveModelRoute(name, available, {
        provider: scope.provider,
        authType,
        keyLabel: scope.connection,
      });
      if (!resolution.ok) continue;
      const { route } = resolution;
      if (scope.connection) return route;
      return (
        takeStored(
          (s) =>
            s.provider === route.provider &&
            s.authType === route.authType &&
            s.model === route.model,
        ) ?? route
      );
    }
    const kept = takeStored((s) => s.model === name);
    if (kept) return kept;
    const resolution = resolveModelRoute(name, available);
    if (!resolution.ok) throw new Error(describeUnresolvedFallback(name));
    return resolution.route;
  });
}
