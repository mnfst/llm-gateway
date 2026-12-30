import { createEffect, createMemo, createResource, on, onCleanup, onMount } from 'solid-js';
import {
  getAvailableModels,
  getComplexityStatus,
  getCustomProviders,
  getEnabledProviders,
  getProviders,
  getSpecificityAssignments,
  getTierAssignments,
  type AvailableModel,
  type ComplexityStatus,
  type CustomProviderData,
  type HeaderTier,
  type RoutingProvider,
  type SpecificityAssignment,
  type TierAssignment,
} from './api.js';
import { listHeaderTiers } from './api/header-tiers.js';
import { createModelParamsStore } from './model-params-store.js';
import { routingPing } from './sse.js';
import { createRouteActions } from './workflow-route-actions.js';
import { createRoutePickers } from './workflow-route-pickers.js';
import { DEFAULT_ROUTE_SLOT, keyRoutes, type RouteCatalog } from './workflow-route-view.js';

/**
 * The routes of a key as the Routing canvas needs them: its default route, its
 * custom tiers, the models and the providers it can use. Everything is read
 * together and kept with the name of the key, so that a key never shows, or
 * writes to, the routes of the one the page showed before.
 */
export interface KeyRouting {
  name: string;
  tiers: TierAssignment[];
  headerTiers: HeaderTier[];
  providers: RoutingProvider[];
  /** The ids of the connections this key may use. */
  enabled: string[];
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  /** True for a key that still uses complexity or task-specific routing. */
  legacy: boolean;
}

/**
 * A key is "legacy" when it configured one of the routing features being
 * retired: complexity routing is on, a tier other than the default has a
 * model, or a task-specific category is active or has a model.
 */
export function usesRetiredRouting(
  complexity: ComplexityStatus | null,
  tiers: TierAssignment[],
  specificity: SpecificityAssignment[],
): boolean {
  if (complexity?.enabled) return true;
  if (tiers.some((t) => t.tier !== DEFAULT_ROUTE_SLOT && t.override_route !== null)) return true;
  return specificity.some((a) => a.is_active || a.override_route !== null);
}

/**
 * The routes cannot be shown without the tiers, the custom tiers and the
 * connections: their failure is the failure of the page. The rest only adds
 * names and notices, so the page shows without it.
 */
async function loadKeyRouting(name: string): Promise<KeyRouting> {
  const [tiers, headerTiers, providers, enabled, models, customProviders, complexity, specificity] =
    await Promise.all([
      getTierAssignments(name),
      listHeaderTiers(name),
      getProviders(name),
      getEnabledProviders(name).catch(() => ({ enabled: [] as string[] })),
      getAvailableModels(name).catch(() => [] as AvailableModel[]),
      getCustomProviders(name).catch(() => [] as CustomProviderData[]),
      getComplexityStatus(name).catch(() => null),
      getSpecificityAssignments(name).catch(() => [] as SpecificityAssignment[]),
    ]);
  return {
    name,
    tiers,
    headerTiers,
    providers,
    enabled: enabled.enabled,
    models,
    customProviders,
    legacy: usesRetiredRouting(complexity, tiers, specificity),
  };
}

/** Reads the routes again when the routing changed elsewhere, or the page comes back to the front. */
function keepFresh(refetch: () => unknown): void {
  createEffect(on(routingPing, () => void refetch(), { defer: true }));
  onMount(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refetch();
    };
    document.addEventListener('visibilitychange', onVisible);
    onCleanup(() => document.removeEventListener('visibilitychange', onVisible));
  });
}

/**
 * A refresh that fails keeps what was read before: the canvas does not go away
 * because one background read did. The first read of a key has nothing to keep.
 */
async function readKeyRouting(name: string, before: KeyRouting | undefined): Promise<KeyRouting> {
  try {
    return await loadKeyRouting(name);
  } catch (error) {
    if (before?.name === name) return before;
    throw error;
  }
}

function createRoutingStore(agentName: () => string) {
  const [loaded, { mutate, refetch }] = createResource(
    agentName,
    (name, info: { value: KeyRouting | undefined }) => readKeyRouting(name, info.value),
  );
  /** The routing of the key in the address; undefined while it loads and when loading failed. */
  const current = createMemo((): KeyRouting | undefined => {
    const value = loaded.error ? undefined : loaded();
    return value && value.name === agentName() ? value : undefined;
  });
  keepFresh(refetch);
  return {
    current,
    refetch,
    error: (): unknown => loaded.error,
    /** Changes what the page holds, for the key the change was made on. */
    patch(name: string, change: (routing: KeyRouting) => KeyRouting) {
      mutate((value) => (value && value.name === name ? change(value) : value));
    },
  };
}

export type RoutingStore = ReturnType<typeof createRoutingStore>;

/** What the canvas reads of the routing: the routes, and the connections the key can use. */
function createRouteViews(store: RoutingStore) {
  const routes = createMemo(() => {
    const routing = store.current();
    return routing ? keyRoutes(routing.tiers, routing.headerTiers) : [];
  });
  const catalog = createMemo((): RouteCatalog => ({
    routes: routes(),
    models: store.current()?.models ?? [],
    customProviders: store.current()?.customProviders ?? [],
  }));
  // A memo: the model picker reads the connections once per model.
  const connectedProviders = createMemo(() => {
    const routing = store.current();
    if (!routing) return [];
    const enabled = new Set(routing.enabled);
    return routing.providers.filter((provider) => enabled.has(provider.id));
  });
  return {
    routes,
    catalog,
    connectedProviders,
    /** The ids of the key's custom tiers; undefined while they are not known. */
    tierIds: () => store.current()?.headerTiers.map((tier) => tier.id),
    /** True once the routes are read: false while they load and when loading failed. */
    ready: () => store.current() !== undefined,
    /** True when the key can reach at least one provider. */
    hasProvider: () => connectedProviders().some((provider) => provider.is_active),
    legacy: () => store.current()?.legacy ?? false,
  };
}

/**
 * The routes of the key on the Routing page, and everything that changes
 * them. A change to a route is written at once through the routing API; only
 * the steps of the canvas wait for Save.
 */
export function createKeyRoutes(agentName: () => string) {
  const store = createRoutingStore(agentName);
  const views = createRouteViews(store);
  const actions = createRouteActions(agentName, store, views.routes);
  return {
    ...views,
    ...actions,
    error: store.error,
    refetch: store.refetch,
    params: createModelParamsStore(agentName),
    pickers: createRoutePickers(actions),
  };
}

export type KeyRoutes = ReturnType<typeof createKeyRoutes>;
