import { fetchJson } from './core.js';

/** Mirrors `ModelDeprecationLevel` in `packages/backend/src/model-deprecations/model-deprecation.types.ts`. */
export type ModelDeprecationLevel =
  'retired' | 'redirected' | 'imminent' | 'scheduled' | 'deprecated';

/** A deprecated model, keyed by the provider id and model id the gateway uses. */
export interface ModelDeprecation {
  provider: string;
  model: string;
  level: ModelDeprecationLevel;
  /** `fails`: calls fail after the shutdown. `redirected`: the provider routes them to a newer model. */
  outcome: 'fails' | 'redirected';
  /** `YYYY-MM-DD` or null. */
  shutdown_on: string | null;
  /** `YYYY-MM-DD` or null. */
  announced_on: string | null;
  /** Days from today (UTC) to `shutdown_on`, computed by the backend. Null without a date. */
  days_until_shutdown: number | null;
  replacement: string | null;
  /** Public page about this deprecation. */
  url: string | null;
  provider_name: string;
}

/** A deprecated model that one harness currently routes to. */
export interface RoutedModelDeprecation extends ModelDeprecation {
  /** Harness slug, as used in dashboard URLs. */
  agent: string;
  agent_display_name: string;
  where: 'tier' | 'specificity' | 'header';
  /** Tier slot, task category, or custom tier name. */
  where_name: string;
  role: 'primary' | 'fallback';
}

export interface ModelDeprecationsResponse {
  items: ModelDeprecation[];
  routed: RoutedModelDeprecation[];
}

/**
 * Always a live read: the deprecations store keeps the last answer itself, so
 * the shared GET cache would only delay what a routing change just made true.
 */
export function getModelDeprecations(): Promise<ModelDeprecationsResponse> {
  return fetchJson<ModelDeprecationsResponse>('/model-deprecations', undefined, { cache: false });
}
