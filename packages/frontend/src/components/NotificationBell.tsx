import {
  createSignal,
  createMemo,
  createEffect,
  For,
  Show,
  onCleanup,
  type Component,
} from 'solid-js';
import '../styles/notifications-bell.css';
import { A } from '@solidjs/router';
import { mutationPing } from '../services/api/core.js';
import { agentPing, routingPing } from '../services/sse.js';
import { buildSubscriptionNotifications } from '../services/broken-subscription-notifications.js';
import {
  brokenSubscriptions,
  refreshBrokenSubscriptions,
  resetBrokenSubscriptionsStore,
} from '../services/broken-subscriptions-store.js';
import { buildDeprecationNotifications } from '../services/model-deprecation-notifications.js';
import {
  refreshModelDeprecations,
  routedDeprecations,
} from '../services/model-deprecations-store.js';

const READ_KEY = 'manifest_notif_read';
/** How often the bell refetches model deprecations when nothing else changed. */
export const DEPRECATIONS_POLL_MS = 60 * 60 * 1000;

function getReadSet(): Set<string> {
  try {
    const raw = localStorage.getItem(READ_KEY);
    if (raw) return new Set(JSON.parse(raw));
  } catch {
    /* ignore */
  }
  return new Set();
}

/** One line of the bell: a bold lead, then what is wrong with it. */
interface BellItem {
  key: string;
  href: string;
  title: string;
  text: string;
}

/** `key` is the key of a bell item. */
function markRead(key: string) {
  const s = getReadSet();
  s.add(key);
  try {
    localStorage.setItem(READ_KEY, JSON.stringify([...s]));
  } catch {
    /* ignore */
  }
}

const NotificationBell: Component = () => {
  const [open, setOpen] = createSignal(false);
  const [readSet, setReadSet] = createSignal(getReadSet());
  let rootRef: HTMLDivElement | undefined;

  // Close on outside click
  if (typeof document !== 'undefined') {
    const handler = (e: MouseEvent) => {
      if (rootRef && !rootRef.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    onCleanup(() => document.removeEventListener('mousedown', handler));
  }

  // Model deprecations are refetched when a key or its routing changes
  // (server events, plus this tab's own saves: a tier or fallback save emits
  // no event), and otherwise once an hour. The catalogue behind them changes
  // about once a day, so a faster poll would only load the database. The store
  // keeps the answer, so the model tags on the Routing page read it without
  // fetching.
  //
  // Subscription connections whose sign-in stopped working are read at the
  // same moments: the gateway sends a routing event when it marks one.
  const [slowTick, setSlowTick] = createSignal(0);
  const slowInterval = setInterval(() => setSlowTick((n) => n + 1), DEPRECATIONS_POLL_MS);
  onCleanup(() => clearInterval(slowInterval));
  // The bell goes with the session: the next account must not see these.
  onCleanup(() => resetBrokenSubscriptionsStore());

  createEffect(() => {
    agentPing();
    routingPing();
    mutationPing();
    slowTick();
    void refreshModelDeprecations();
    void refreshBrokenSubscriptions();
  });

  // A broken sign-in fails requests now, so it comes before a model that retires later.
  const items = createMemo<BellItem[]>(() => [
    ...buildSubscriptionNotifications(brokenSubscriptions()),
    ...buildDeprecationNotifications(routedDeprecations()).map((item) => ({
      key: item.key,
      href: item.href,
      title: item.model,
      text: item.text,
    })),
  ]);

  const unreadCount = createMemo(() => items().filter((item) => !readSet().has(item.key)).length);

  const handleClick = (key: string) => {
    markRead(key);
    setReadSet(getReadSet());
    setOpen(false);
  };

  return (
    <Show when={items().length > 0}>
      <div ref={rootRef} style="position: relative;">
        <button
          class="btn btn--outline btn--sm"
          style="position: relative; padding: 6px; display: flex; align-items: center;"
          onClick={() => setOpen(!open())}
          aria-label="Notifications"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="18"
            height="18"
            fill="currentColor"
            viewBox="0 0 24 24"
          >
            <path d="M19 12.59V10c0-3.22-2.18-5.93-5.14-6.74C13.57 2.52 12.85 2 12 2s-1.56.52-1.86 1.26C7.18 4.08 5 6.79 5 10v2.59L3.29 14.3a1 1 0 0 0-.29.71v2c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-2c0-.27-.11-.52-.29-.71zM19 16H5v-.59l1.71-1.71a1 1 0 0 0 .29-.71v-3c0-2.76 2.24-5 5-5s5 2.24 5 5v3c0 .27.11.52.29.71L19 15.41zm-4.18 4H9.18c.41 1.17 1.51 2 2.82 2s2.41-.83 2.82-2" />
          </svg>
          <Show when={unreadCount() > 0}>
            <span style="position: absolute; top: 2px; right: 2px; width: 8px; height: 8px; border-radius: 50%; background: hsl(var(--destructive));" />
          </Show>
        </button>

        <Show when={open()}>
          <div class="notif-dropdown">
            <div class="notif-dropdown__header">Notifications</div>
            <div class="notif-dropdown__list">
              <For each={items()}>
                {(item) => {
                  const isRead = () => readSet().has(item.key);
                  return (
                    <A
                      href={item.href}
                      class="notif-dropdown__item"
                      classList={{ 'notif-dropdown__item--read': isRead() }}
                      onClick={() => handleClick(item.key)}
                    >
                      <div class="notif-dropdown__dot-col">
                        <Show when={!isRead()}>
                          <span class="notif-dropdown__dot" />
                        </Show>
                      </div>
                      <span class="notif-dropdown__text">
                        <strong>{item.title}</strong>
                        {item.text}
                      </span>
                    </A>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
};

export default NotificationBell;
