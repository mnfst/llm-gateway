import { createSignal } from 'solid-js';
import { getBrokenSubscriptions, type BrokenSubscription } from './api/broken-subscriptions.js';

/**
 * Subscription connections whose sign-in stopped working, for the
 * notification bell, which refreshes them on its own cadence.
 */

const [connections, setConnections] = createSignal<BrokenSubscription[]>([]);

let inflight: Promise<void> | null = null;
/** Set when a refresh is asked for while one is in flight: one more follows it. */
let again = false;

/**
 * Fetch the broken connections. Concurrent callers share one request, and a
 * call that lands while it is in flight makes one more follow it, so a
 * connection disconnected mid-request does not stay listed. Never rejects: on
 * a failure the previous answer stays in place.
 */
export function refreshBrokenSubscriptions(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  const request: Promise<void> = getBrokenSubscriptions()
    .then((next) => {
      setConnections(next.connections);
    })
    .catch(() => undefined)
    .finally(() => {
      inflight = null;
      if (again) {
        again = false;
        void refreshBrokenSubscriptions();
      }
    });
  inflight = request;
  return request;
}

/** Subscription connections that need a new sign-in. Reactive. */
export function brokenSubscriptions(): BrokenSubscription[] {
  return connections();
}

/** Empty the store: the bell does it when it goes away with the session, and tests between cases. */
export function resetBrokenSubscriptionsStore(next: BrokenSubscription[] = []): void {
  setConnections(next);
  inflight = null;
  again = false;
}
