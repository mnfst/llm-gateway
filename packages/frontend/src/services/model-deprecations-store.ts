import { createMemo, createRoot, createSignal } from 'solid-js';
import { SHARED_PROVIDER_BY_ID_OR_ALIAS } from 'manifest-shared';
import {
  getModelDeprecations,
  type ModelDeprecation,
  type ModelDeprecationsResponse,
  type RoutedModelDeprecation,
} from './api/model-deprecations.js';

/**
 * Deprecated models of the workspace, fetched once and shared by every model
 * tag and by the notification bell. The bell refreshes it on its own cadence
 * (harness and routing changes, plus a slow poll), so tags stay current
 * without each of them fetching anything.
 */

const [response, setResponse] = createSignal<ModelDeprecationsResponse | null>(null);

let inflight: Promise<void> | null = null;
/** Set when a refresh is asked for while one is in flight: one more follows it. */
let again = false;
/** Bumped by every reset so a fetch started before it cannot write back. */
let generation = 0;

/** Registry id of a provider id or alias, so `google` and `gemini` share one key. */
function providerKey(provider: string): string {
  const lower = provider.trim().toLowerCase();
  return SHARED_PROVIDER_BY_ID_OR_ALIAS.get(lower)?.id ?? lower;
}

function pairKey(provider: string, model: string): string {
  return `${providerKey(provider)}\n${model}`;
}

const byPair = createRoot(() =>
  createMemo(() => {
    const index = new Map<string, ModelDeprecation>();
    for (const item of response()?.items ?? []) {
      const key = pairKey(item.provider, item.model);
      if (!index.has(key)) index.set(key, item);
    }
    return index;
  }),
);

/**
 * Fetch the workspace's deprecations. Concurrent callers share one request,
 * and a call that lands while it is in flight makes one more follow it, so a
 * routing change saved mid-request is not missed. Never rejects: on a failure
 * the previous answer stays in place, so a network blip does not make tags
 * flicker away.
 */
export function refreshModelDeprecations(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  const owner = generation;
  const request: Promise<void> = getModelDeprecations()
    .then((next) => {
      if (generation === owner) setResponse(next);
    })
    .catch(() => undefined)
    .finally(() => {
      if (inflight !== request) return;
      inflight = null;
      if (again) {
        again = false;
        void refreshModelDeprecations();
      }
    });
  inflight = request;
  return request;
}

/**
 * The deprecation of a model as a route names it, or null. Reactive. The model
 * id must be the one the route stores: the backend already did the matching
 * and keys its answer by that exact id.
 */
export function getDeprecation(
  provider: string | null | undefined,
  model: string | null | undefined,
): ModelDeprecation | null {
  if (!provider || !model) return null;
  return byPair().get(pairKey(provider, model)) ?? null;
}

/** Deprecated models that live routing rules point at. Reactive. */
export function routedDeprecations(): RoutedModelDeprecation[] {
  return response()?.routed ?? [];
}

/** Reset the store (tests, or signing out). */
export function resetModelDeprecationsStore(next: ModelDeprecationsResponse | null = null): void {
  setResponse(next);
  inflight = null;
  again = false;
  generation += 1;
}
