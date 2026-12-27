/**
 * SharedWorker that holds the dashboard's only connection to `/api/v1/events`
 * and hands every event to the tabs that joined.
 *
 * The browser runs one instance per script URL and name. The name carries the
 * session id, and the built URL carries a content hash, so tabs of another login
 * or of another dashboard version never join this one.
 */
import { EVENTS_URL, STREAM_EVENTS } from './event-stream-types.js';
import type { TabMessage, WorkerMessage } from './event-stream-types.js';

const RETRY_MIN_MS = 3_000;
const RETRY_MAX_MS = 60_000;

const tabs = new Set<MessagePort>();
let source: EventSource | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryMs = RETRY_MIN_MS;

function broadcast(message: WorkerMessage): void {
  for (const tab of tabs) tab.postMessage(message);
}

function open(): void {
  clearTimeout(retryTimer);
  const es = new EventSource(EVENTS_URL);
  source = es;
  for (const type of STREAM_EVENTS) es.addEventListener(type, () => broadcast(type));
  es.addEventListener('open', () => {
    retryMs = RETRY_MIN_MS;
  });
  // EventSource reconnects by itself after a dropped connection, but gives up
  // for good on an HTTP error (a reverse proxy answering 502 while the backend
  // restarts). Every tab depends on this one, so keep trying.
  es.addEventListener('error', () => {
    if (es.readyState !== EventSource.CLOSED || source !== es) return;
    source = null;
    retryTimer = setTimeout(open, retryMs);
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
  });
}

function join(tab: MessagePort): void {
  tabs.add(tab);
  tab.postMessage('ready' satisfies WorkerMessage);
  if (!source) open();
}

function leave(tab: MessagePort): void {
  tabs.delete(tab);
  if (tabs.size > 0) return;
  clearTimeout(retryTimer);
  source?.close();
  source = null;
}

self.addEventListener('connect', (event) => {
  const tab = (event as MessageEvent).ports[0]!;
  tab.addEventListener('message', (e: MessageEvent<TabMessage>) => {
    if (e.data === 'hello') join(tab);
    else leave(tab);
  });
  // Fired when the tab is gone, in browsers that support it. Elsewhere a closed
  // tab's port stays in the set, where posting to it does nothing.
  tab.addEventListener('close', () => leave(tab));
  tab.start();
});
