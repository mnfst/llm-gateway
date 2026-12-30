import { createSignal } from 'solid-js';
import { TIER_COLORS, type TierColor } from 'manifest-shared';
import {
  clearFallbacks,
  overrideTier,
  refreshModels,
  setFallbacks,
  setTierResponseMode,
  type AuthType,
  type HeaderTier,
  type ModelRoute,
  type ResponseMode,
  type TierAssignment,
} from './api.js';
import {
  clearHeaderTierFallbacks,
  createHeaderTier,
  deleteHeaderTier,
  overrideHeaderTier,
  setHeaderTierFallbacks,
  setHeaderTierResponseMode,
  updateHeaderTier,
} from './api/header-tiers.js';
import { withFallbackRoute } from '../pages/RoutingActions.js';
import { toast } from './toast-store.js';
import { DEFAULT_ROUTE_SLOT, MAX_FALLBACKS, type KeyRoute } from './workflow-route-view.js';
import type { KeyRouting, RoutingStore } from './workflow-routes.js';

/** The header a new route is reached with until an If branch says otherwise. */
export const NEW_ROUTE_HEADER = 'x-manifest-tier';

/** The colours a new route takes first: the greys read as "no colour". */
const GREYS: readonly TierColor[] = ['slate', 'gray', 'zinc', 'stone'];

/** "Route 1", "Route 2"…: the first name no custom tier of the key has. */
export function newRouteName(tiers: readonly HeaderTier[]): string {
  const taken = new Set(tiers.map((tier) => tier.name.trim().toLowerCase()));
  let n = tiers.length + 1;
  while (taken.has(`route ${n}`)) n += 1;
  return `Route ${n}`;
}

/** A colour no custom tier of the key has yet; once all are taken, they are used again. */
export function newRouteColor(tiers: readonly HeaderTier[]): TierColor {
  const bright = TIER_COLORS.filter((color) => !GREYS.includes(color));
  const used = new Set(tiers.map((tier) => tier.badge_color));
  return bright.find((color) => !used.has(color)) ?? bright[tiers.length % bright.length]!;
}

function isDefault(slot: string): boolean {
  return slot === DEFAULT_ROUTE_SLOT;
}

/** The tiers with one of them replaced; added when the key had no row for it yet. */
function withTier(routing: KeyRouting, row: TierAssignment): KeyRouting {
  const known = routing.tiers.some((tier) => tier.tier === row.tier);
  const tiers = known
    ? routing.tiers.map((tier) => (tier.tier === row.tier ? row : tier))
    : [...routing.tiers, row];
  return { ...routing, tiers };
}

function withHeaderTier(routing: KeyRouting, row: HeaderTier): KeyRouting {
  const known = routing.headerTiers.some((tier) => tier.id === row.id);
  const headerTiers = known
    ? routing.headerTiers.map((tier) => (tier.id === row.id ? row : tier))
    : [...routing.headerTiers, row];
  return { ...routing, headerTiers };
}

/** The fallbacks of a route as the server keeps them, written into what the page holds. */
function withFallbacks(routing: KeyRouting, slot: string, routes: ModelRoute[]): KeyRouting {
  const fallback_routes = routes.length > 0 ? routes : null;
  if (isDefault(slot)) {
    return {
      ...routing,
      tiers: routing.tiers.map((tier) =>
        tier.tier === DEFAULT_ROUTE_SLOT ? { ...tier, fallback_routes } : tier,
      ),
    };
  }
  return {
    ...routing,
    headerTiers: routing.headerTiers.map((tier) =>
      tier.id === slot ? { ...tier, fallback_routes } : tier,
    ),
  };
}

type Write = <T>(
  slot: string,
  call: (name: string) => Promise<T>,
  apply: (routing: KeyRouting, result: T) => KeyRouting,
  done: string,
) => Promise<T | undefined>;

/** Writes the fallbacks of a route. */
function createFallbackActions(write: Write, routes: () => KeyRoute[]) {
  const fallbacksOf = (slot: string) => routes().find((route) => route.slot === slot)?.fallbacks;
  const save = (slot: string, next: ModelRoute[], done: string) => {
    const models = next.map((route) => route.model);
    const call = (name: string): Promise<unknown> => {
      if (next.length === 0) {
        return isDefault(slot) ? clearFallbacks(name, slot) : clearHeaderTierFallbacks(name, slot);
      }
      return isDefault(slot)
        ? setFallbacks(name, slot, models, next)
        : setHeaderTierFallbacks(name, slot, models, next);
    };
    return write(slot, call, (routing) => withFallbacks(routing, slot, next), done);
  };
  return {
    /** Adds a fallback, or puts it in the place of the one at `replaceIndex`. */
    async addFallback(
      slot: string,
      model: string,
      provider: string,
      authType?: AuthType,
      key?: string,
      replaceIndex?: number,
    ) {
      const current = fallbacksOf(slot);
      if (!current) return;
      if (replaceIndex === undefined && current.length >= MAX_FALLBACKS) return;
      const next = withFallbackRoute(current, model, provider, authType, key, replaceIndex);
      // The same model on the same connection is already a fallback of the route.
      if (!next) return;
      await save(slot, next, replaceIndex === undefined ? 'Fallback added' : 'Fallback updated');
    },
    /** The fallbacks of a route in a new order, or with one taken out. */
    setFallbacks: (slot: string, next: ModelRoute[]) => save(slot, next, 'Fallbacks updated'),
  };
}

/** Writes the model and the response mode of a route. */
function createModelActions(write: Write) {
  return {
    setModel(slot: string, model: string, provider: string, authType?: AuthType, key?: string) {
      if (isDefault(slot)) {
        return write(
          slot,
          (name) => overrideTier(name, slot, model, provider, authType, key),
          withTier,
          'Routing updated',
        );
      }
      return write(
        slot,
        (name) => overrideHeaderTier(name, slot, model, provider, authType, key),
        withHeaderTier,
        'Routing updated',
      );
    },
    setResponseMode(slot: string, mode: ResponseMode) {
      const done =
        mode === 'stream' ? 'Every answer of this route is streamed' : 'Answers follow the request';
      if (isDefault(slot)) {
        return write(slot, (name) => setTierResponseMode(name, slot, mode), withTier, done);
      }
      return write(
        slot,
        (name) => setHeaderTierResponseMode(name, slot, mode),
        withHeaderTier,
        done,
      );
    },
  };
}

/** Creates, renames, recolours and deletes the custom tiers of the key. */
function createTierActions(write: Write, store: RoutingStore) {
  return {
    /** A new route, off until a step of the saved canvas uses it. Undefined when it failed. */
    createRoute() {
      const tiers = store.current()?.headerTiers ?? [];
      const name = newRouteName(tiers);
      const input = {
        name,
        header_key: NEW_ROUTE_HEADER,
        header_value: name,
        badge_color: newRouteColor(tiers),
        enabled: false,
      };
      return write('new', (key) => createHeaderTier(key, input), withHeaderTier, 'Route created');
    },
    updateRoute(id: string, patch: { name?: string; badge_color?: TierColor }) {
      return write(id, (key) => updateHeaderTier(key, id, patch), withHeaderTier, 'Route updated');
    },
    /** True when the route was deleted. */
    async deleteRoute(id: string) {
      const gone = await write(
        id,
        async (key) => {
          await deleteHeaderTier(key, id);
          return true;
        },
        (routing) => ({
          ...routing,
          headerTiers: routing.headerTiers.filter((tier) => tier.id !== id),
        }),
        'Route deleted',
      );
      return gone === true;
    },
  };
}

/**
 * Everything that changes a route. Each change is written at once, for the
 * key the page showed when it started, and what the server answers replaces
 * what the page holds.
 */
export function createRouteActions(
  agentName: () => string,
  store: RoutingStore,
  routes: () => KeyRoute[],
) {
  /** The route being written (`new` while one is created), or null. */
  const [busy, setBusy] = createSignal<string | null>(null);
  const [refreshing, setRefreshing] = createSignal(false);
  const write: Write = async (slot, call, apply, done) => {
    const name = agentName();
    setBusy(slot);
    try {
      const result = await call(name);
      store.patch(name, (routing) => apply(routing, result));
      toast.success(done);
      return result;
    } catch {
      // fetchMutate already showed why: what the page holds is left as it was.
      return undefined;
    } finally {
      setBusy(null);
    }
  };
  return {
    busy,
    refreshing,
    ...createModelActions(write),
    ...createFallbackActions(write, routes),
    ...createTierActions(write, store),
    /** Asks every connection of the key for its models again. */
    async refreshModels() {
      if (refreshing()) return;
      setRefreshing(true);
      try {
        await refreshModels(agentName());
        await store.refetch();
        toast.success('Models refreshed');
      } catch {
        // fetchMutate already showed why.
      } finally {
        setRefreshing(false);
      }
    },
  };
}
