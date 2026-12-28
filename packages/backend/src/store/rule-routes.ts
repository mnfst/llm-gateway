import type { ModelRoute, RuleRoutes } from 'manifest-shared';

/** What takes the place of the model at one position: 0 is the primary, then the fallbacks. */
export interface RouteSwap {
  position: number;
  from: ModelRoute;
  to: ModelRoute | null;
}

/** The same model served the same way. A pin on a connection only counts when both have one. */
function isSameChoice(a: ModelRoute, b: ModelRoute): boolean {
  return (
    a.provider.toLowerCase() === b.provider.toLowerCase() &&
    a.authType === b.authType &&
    a.model === b.model &&
    (!a.keyLabel || !b.keyLabel || a.keyLabel.toLowerCase() === b.keyLabel.toLowerCase())
  );
}

/**
 * One rule with every swap made at once. A model that would be there twice is
 * kept where it is tried first, and a primary with no replacement leaves its
 * place to the first fallback. Null when a swap does not match what is stored.
 */
export function swapInRule(
  rule: RuleRoutes,
  swaps: readonly RouteSwap[],
): { routes: RuleRoutes; duplicates: Set<number> } | null {
  const primary = rule.override_route ?? rule.auto_assigned_route;
  const slots: (ModelRoute | null)[] = [primary, ...(rule.fallback_routes ?? [])];
  const swapped = new Map(swaps.map((swap) => [swap.position, swap]));
  for (const { position, from } of swaps) {
    const stored = slots[position];
    if (!stored || JSON.stringify(identity(stored)) !== JSON.stringify(identity(from))) return null;
  }

  const duplicates = new Set<number>();
  const kept: { route: ModelRoute; position: number }[] = [];
  slots.forEach((route, position) => {
    const swap = swapped.get(position);
    const next = swap ? swap.to : route;
    if (!next) return;
    const twin = kept.find((earlier) => isSameChoice(earlier.route, next));
    if (!twin) kept.push({ route: next, position });
    // Two entries that were already there are the user's own choice.
    else if (swap) duplicates.add(position);
    else if (swapped.has(twin.position)) duplicates.add(twin.position);
    else kept.push({ route: next, position });
  });

  const routes = kept.map(({ route }) => route);
  if (!swapped.has(0)) {
    const fallbacks = primary ? routes.slice(1) : routes;
    return {
      routes: { ...rule, fallback_routes: fallbacks.length > 0 ? fallbacks : null },
      duplicates,
    };
  }
  const [first, ...rest] = routes;
  return {
    routes: {
      override_route: first ?? null,
      // It would come back as the primary once the override is gone.
      auto_assigned_route: null,
      fallback_routes: rest.length > 0 ? rest : null,
    },
    duplicates,
  };
}

/** A route without the order its fields were stored in. */
export function identity({ provider, authType, model, keyLabel }: ModelRoute): unknown[] {
  return [provider, authType, model, keyLabel ?? null];
}

/** Whether two rules hold the same routes, whatever the order of their fields. */
export function sameRoutes(a: RuleRoutes, b: RuleRoutes): boolean {
  const flat = (rule: RuleRoutes) =>
    JSON.stringify([
      rule.override_route && identity(rule.override_route),
      rule.auto_assigned_route && identity(rule.auto_assigned_route),
      (rule.fallback_routes ?? []).map(identity),
    ]);
  return flat(a) === flat(b);
}
