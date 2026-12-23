import type { ModelRoute } from 'manifest-shared';
import { expandProviderNames } from '../../common/constants/providers';
import { resolveMetadataEntry } from '../../model-discovery/metadata-identity';
import type { DiscoveredModel } from '../../model-discovery/model-fetcher';
import type { ModelsDevModelEntry } from '../../database/models-dev-sync.service';

interface ModelsDevContextLookup {
  lookupModelCapabilities(providerId: string, modelId: string): ModelsDevModelEntry | null;
}

/**
 * Windows that came from a real source: the serving runtime (llama.cpp), the
 * provider's own /models response, or Manifest's curated subscription caps.
 * A model without one of these may carry the discovery default (128k), which
 * is a guess and must never be published as a fact.
 */
const SOURCED_WINDOWS: ReadonlySet<DiscoveredModel['contextWindowSource']> = new Set([
  'runtime',
  'provider',
  'subscription_config',
]);

function validWindow(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

/**
 * The context window of a discovered model when something actually states it,
 * else undefined. Falls back to models.dev, the same lookup the
 * `?capabilities=true` projection uses.
 */
export function knownContextWindow(
  model: DiscoveredModel,
  modelsDev: ModelsDevContextLookup,
): number | undefined {
  if (SOURCED_WINDOWS.has(model.contextWindowSource)) return validWindow(model.contextWindow);
  const { entry } = resolveMetadataEntry(model.provider, model.id, (providerId, modelId) =>
    modelsDev.lookupModelCapabilities(providerId, modelId),
  );
  return validWindow(entry?.contextWindow);
}

/** One lookup per model object for the lifetime of a single listing. */
export function memoizedContextWindow(
  modelsDev: ModelsDevContextLookup,
): (model: DiscoveredModel) => number | undefined {
  const seen = new Map<DiscoveredModel, number | undefined>();
  return (model) => {
    if (!seen.has(model)) seen.set(model, knownContextWindow(model, modelsDev));
    return seen.get(model);
  };
}

function routeTargets(route: ModelRoute, model: DiscoveredModel): boolean {
  if (model.id !== route.model) return false;
  if (!expandProviderNames([route.provider]).has(model.provider.toLowerCase())) return false;
  return !route.authType || !model.authType || model.authType === route.authType;
}

/**
 * The smallest known window among the models these routes point at: the one
 * size every request through them fits. Routes whose model is not discovered,
 * or whose window is unknown, are skipped. Undefined when no window is known.
 */
export function contextLengthFloor(
  routes: readonly ModelRoute[],
  models: readonly DiscoveredModel[],
  windowOf: (model: DiscoveredModel) => number | undefined,
): number | undefined {
  let floor: number | undefined;
  for (const route of routes) {
    for (const model of models) {
      if (!routeTargets(route, model)) continue;
      const window = windowOf(model);
      if (window !== undefined && (floor === undefined || window < floor)) floor = window;
    }
  }
  return floor;
}
