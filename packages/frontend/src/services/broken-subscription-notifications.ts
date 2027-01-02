import type { BrokenSubscription } from './api/broken-subscriptions.js';
import { getProvider } from './provider-utils.js';

/** One line of the notification bell about a subscription that needs a new sign-in. */
export interface SubscriptionNotification {
  /** Read-state key: the connection and when it failed, so a later failure reads as new. */
  key: string;
  /** The connection's page, where it is disconnected. */
  href: string;
  /** The connection, in bold. */
  title: string;
  /** What follows the title, starting with a space. */
  text: string;
}

const KEY_PREFIX = 'subscription';
const DEFAULT_LABEL = 'default';

/** "OpenAI subscription", or "OpenAI subscription (Work)" for a connection the account named. */
function connectionTitle(connection: BrokenSubscription): string {
  const name = getProvider(connection.provider)?.name ?? connection.provider;
  const named = connection.label.trim().toLowerCase() !== DEFAULT_LABEL;
  return named ? `${name} subscription (${connection.label})` : `${name} subscription`;
}

/**
 * Bell lines for the subscription connections whose sign-in stopped working,
 * in the order the backend gives them (the longest broken first). A new
 * sign-in adds a connection and leaves the broken one in place, which is why
 * the line says to disconnect it first.
 */
export function buildSubscriptionNotifications(
  connections: BrokenSubscription[],
): SubscriptionNotification[] {
  return connections.map((connection) => ({
    key: [KEY_PREFIX, connection.id, connection.failed_at].join('|'),
    href: `/providers/connections/${encodeURIComponent(connection.id)}`,
    title: connectionTitle(connection),
    text: ' can no longer sign in, so requests through it fail. Disconnect it, then sign in again.',
  }));
}
