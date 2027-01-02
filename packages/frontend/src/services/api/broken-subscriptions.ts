import { fetchJson } from './core.js';

/** A subscription connection whose sign-in the gateway can no longer refresh. */
export interface BrokenSubscription {
  /** Connection id, as in `/providers/connections/:id`. */
  id: string;
  provider: string;
  label: string;
  /** ISO-8601, when the sign-in first failed. */
  failed_at: string;
}

export interface BrokenSubscriptionsResponse {
  connections: BrokenSubscription[];
}

/**
 * Always a live read: the store keeps the last answer itself, and a cached one
 * would keep showing a connection that was just disconnected.
 */
export function getBrokenSubscriptions(): Promise<BrokenSubscriptionsResponse> {
  return fetchJson<BrokenSubscriptionsResponse>('/providers/broken-subscriptions', undefined, {
    cache: false,
  });
}
