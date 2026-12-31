import { createSignal, type Accessor, type Setter } from 'solid-js';
import { toast } from '../services/toast-store.js';
import {
  overrideTier,
  resetTier,
  resetAllTiers,
  setFallbacks,
  type TierAssignment,
  type AuthType,
  type ModelRoute,
} from '../services/api.js';
import { effectiveTierRoute } from '../services/effective-tier-route.js';

interface RoutingActionsInput {
  agentName: () => string;
  tiers: Accessor<TierAssignment[] | undefined>;
  mutateTiers: Setter<TierAssignment[] | undefined>;
  refetchAll: () => Promise<void>;
  setInstructionModal: Setter<'enable' | 'disable' | null>;
}

/**
 * The fallback routes with one more added at the end, or put in the place of
 * the one at `replaceIndex`. Null when the same route is already there.
 *
 * The full (provider, authType, model[, keyLabel]) tuple goes onto the route:
 * without it the backend can't tell which connection is meant when two of them
 * offer the same model id. For the same reason only the full tuple makes a
 * duplicate, so one model can be a fallback on several connections.
 */
export const DUPLICATE_ROUTE_MESSAGE = 'This model already uses that connection in this route';

export function withFallbackRoute(
  routes: ModelRoute[],
  modelName: string,
  providerId: string,
  authType: AuthType = 'api_key',
  providerKeyLabel?: string,
  replaceIndex?: number,
): ModelRoute[] | null {
  const newRoute: ModelRoute = {
    provider: providerId,
    authType,
    model: modelName,
    ...(providerKeyLabel ? { keyLabel: providerKeyLabel } : {}),
  };
  const isDuplicate = routes.some(
    (r) =>
      r.provider.toLowerCase() === providerId.toLowerCase() &&
      r.authType === authType &&
      r.model === modelName &&
      (r.keyLabel ?? null) === (newRoute.keyLabel ?? null),
  );
  if (isDuplicate) return null;
  return replaceIndex === undefined
    ? [...routes, newRoute]
    : routes.map((r, i) => (i === replaceIndex ? newRoute : r));
}

export function createRoutingActions(input: RoutingActionsInput) {
  const [changingTier, setChangingTier] = createSignal<string | null>(null);
  const [resettingAll, setResettingAll] = createSignal(false);
  const [resettingTier, setResettingTier] = createSignal<string | null>(null);
  const [addingFallback, setAddingFallback] = createSignal<string | null>(null);
  const [fallbackOverrides, setFallbackOverrides] = createSignal<Record<string, string[]>>({});

  const getTier = (tierId: string): TierAssignment | undefined =>
    input.tiers()?.find((t) => t.tier === tierId);

  const getFallbacksFor = (tierId: string): string[] => {
    const overrides = fallbackOverrides();
    if (tierId in overrides) return overrides[tierId]!;
    return getTier(tierId)?.fallback_routes?.map((r) => r.model) ?? [];
  };

  const handleOverride = async (
    tierId: string,
    modelName: string,
    providerId: string,
    authType?: AuthType,
    providerKeyLabel?: string,
  ) => {
    setChangingTier(tierId);
    try {
      const updated = await overrideTier(
        input.agentName(),
        tierId,
        modelName,
        providerId,
        authType,
        providerKeyLabel,
      );
      input.mutateTiers((prev) => prev?.map((t) => (t.tier === tierId ? updated : t)));
      toast.success('Routing updated');
    } catch {
      // error toast from fetchMutate
    } finally {
      setChangingTier(null);
    }
  };

  /**
   * Pin a tier to a specific provider key label.
   * Re-uses the existing PUT /tiers/:tier endpoint by re-sending the current
   * (model, provider, authType) tuple — the only delta is the new
   * providerKeyLabel. The caller supplies the resolved providerId because
   * tiers with no explicit route have a null override_route, and the DTO
   * requires a non-empty provider value.
   */
  const handlePinKey = async (
    tierId: string,
    providerId: string,
    providerKeyLabel: string | null,
    authType?: AuthType,
  ) => {
    const tier = getTier(tierId);
    const effective = effectiveTierRoute(tier);
    const model = effective?.model;
    if (!tier || !model || !providerId) return;
    setChangingTier(tierId);
    try {
      const updated = await overrideTier(
        input.agentName(),
        tierId,
        model,
        providerId,
        authType ?? effective?.authType,
        providerKeyLabel ?? undefined,
      );
      input.mutateTiers((prev) => prev?.map((t) => (t.tier === tierId ? updated : t)));
      toast.success(providerKeyLabel ? `Pinned to "${providerKeyLabel}" key` : 'Key pin cleared');
    } catch {
      // error toast from fetchMutate
    } finally {
      setChangingTier(null);
    }
  };

  const handleResetAll = async () => {
    setResettingAll(true);
    try {
      await resetAllTiers(input.agentName());
      input.mutateTiers((prev) =>
        prev?.map((t) => ({
          ...t,
          override_route: null,
          fallback_routes: null,
        })),
      );
      toast.success('All tier routes cleared');
    } catch {
      // error toast from fetchMutate
    } finally {
      setResettingAll(false);
    }
  };

  const handleReset = async (tierId: string) => {
    setResettingTier(tierId);
    try {
      await resetTier(input.agentName(), tierId);
      input.mutateTiers((prev) =>
        prev?.map((t) =>
          t.tier === tierId ? { ...t, override_route: null, fallback_routes: null } : t,
        ),
      );
      toast.success('Tier route cleared');
    } catch {
      // error toast from fetchMutate
    } finally {
      setResettingTier(null);
    }
  };

  const handleAddFallback = async (
    tierId: string,
    modelName: string,
    providerId: string,
    authType?: AuthType,
    providerKeyLabel?: string,
    replaceIndex?: number,
  ) => {
    // The key label comes from the explicit pick in the key picker. The
    // primary's pin is not inherited, so the same model can be added under
    // each key in turn.
    const updatedRoutes = withFallbackRoute(
      getTier(tierId)?.fallback_routes ?? [],
      modelName,
      providerId,
      authType,
      providerKeyLabel,
      replaceIndex,
    );
    if (!updatedRoutes) {
      toast.error(DUPLICATE_ROUTE_MESSAGE);
      return;
    }
    const updated = updatedRoutes.map((r) => r.model);
    setFallbackOverrides((prev) => ({ ...prev, [tierId]: updated }));
    setAddingFallback(tierId);
    try {
      const persistedRoutes = await setFallbacks(input.agentName(), tierId, updated, updatedRoutes);
      input.mutateTiers((prev) =>
        prev?.map((t) => (t.tier === tierId ? { ...t, fallback_routes: persistedRoutes } : t)),
      );
      toast.success(replaceIndex === undefined ? 'Fallback added' : 'Fallback updated');
    } catch {
      // error toast from fetchMutate
    } finally {
      setAddingFallback(null);
      setFallbackOverrides((prev) => {
        const next = { ...prev };
        delete next[tierId];
        return next;
      });
    }
  };

  const handleFallbackUpdate = (
    tierId: string,
    updatedFallbacks: string[],
    updatedRoutes?: ModelRoute[] | null,
  ) => {
    setFallbackOverrides((prev) => {
      const next = { ...prev };
      delete next[tierId];
      return next;
    });
    void updatedFallbacks; // names are derived from routes; kept in signature for caller convenience
    input.mutateTiers((prev) =>
      prev?.map((t) =>
        t.tier === tierId
          ? {
              ...t,
              ...(updatedRoutes !== undefined ? { fallback_routes: updatedRoutes } : {}),
            }
          : t,
      ),
    );
  };

  return {
    changingTier,
    resettingAll,
    resettingTier,
    addingFallback,
    getTier,
    getFallbacksFor,
    handleOverride,
    handlePinKey,
    handleResetAll,
    handleReset,
    handleAddFallback,
    handleFallbackUpdate,
  };
}
