import workerUrl from './event-stream.worker.ts?sharedworker&url';
import { EVENTS_URL, STREAM_EVENTS } from './event-stream-types.js';
import type { StreamEvent, TabMessage, WorkerMessage } from './event-stream-types.js';

type OnEvent = (type: StreamEvent) => void;

/** The part of EventSource the dashboard uses. */
export interface EventStream {
  addEventListener(type: StreamEvent, listener: () => void): void;
  close(): void;
}

/** How long the worker may take to answer before the tab stops relying on it. */
const READY_TIMEOUT_MS = 10_000;
const CHECK_EVERY_MS = 30_000;

function openOwnStream(onEvent: OnEvent): () => void {
  const es = new EventSource(EVENTS_URL);
  for (const type of STREAM_EVENTS) es.addEventListener(type, () => onEvent(type));
  return () => es.close();
}

/**
 * Throws when the browser refuses to create the worker. `onLost` reports whether
 * the worker had been working, as opposed to never starting properly.
 */
function joinSharedStream(
  sessionId: string,
  onEvent: OnEvent,
  onLost: (hadWorked: boolean) => void,
): () => void {
  const worker = new SharedWorker(workerUrl, {
    type: 'module',
    name: `manifest-events-${sessionId}`,
  });
  const { port } = worker;
  const startedAt = Date.now();
  let answered = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const send = (message: TabMessage) => port.postMessage(message);
  const checkAlive = () => {
    clearTimeout(timer);
    timer = setTimeout(lost, READY_TIMEOUT_MS);
    send('hello');
  };
  // Nothing tells a tab that the worker died (a crash, or a phone that killed it
  // in the background), so the tab on screen asks from time to time.
  const checkIfVisible = () => {
    if (document.visibilityState === 'visible') checkAlive();
  };
  const interval = setInterval(checkIfVisible, CHECK_EVERY_MS);
  // Nor does anything tell the worker that a tab is gone. `pageshow` rejoins
  // when the browser restores the page from its back/forward cache.
  const onPageHide = () => send('bye');
  const leave = () => {
    clearTimeout(timer);
    clearInterval(interval);
    document.removeEventListener('visibilitychange', checkIfVisible);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', checkAlive);
    worker.removeEventListener('error', lost);
    send('bye');
    port.close();
  };
  function lost() {
    leave();
    onLost(answered && Date.now() - startedAt > READY_TIMEOUT_MS);
  }

  port.addEventListener('message', (e: MessageEvent<WorkerMessage>) => {
    if (e.data !== 'ready') return onEvent(e.data);
    answered = true;
    clearTimeout(timer);
  });
  worker.addEventListener('error', lost);
  document.addEventListener('visibilitychange', checkIfVisible);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', checkAlive);
  port.start();
  checkAlive();
  return leave;
}

/**
 * Open the dashboard's live events.
 *
 * All tabs of one login share a single connection: over HTTP/1.1 a browser opens
 * at most 6 connections per origin, so one permanent stream per tab left nothing
 * for the 7th. A tab falls back to its own connection when the browser has no
 * SharedWorker or when the worker does not start. A worker that worked and then
 * died is started again.
 */
export function openEventStream(sessionId: string): EventStream {
  const events = new EventTarget();
  const onEvent: OnEvent = (type) => events.dispatchEvent(new Event(type));
  let stop: () => void;
  const connect = (shared: boolean) => {
    if (shared) {
      try {
        stop = joinSharedStream(sessionId, onEvent, connect);
        return;
      } catch {
        // The browser refused to create the worker.
      }
    }
    stop = openOwnStream(onEvent);
  };
  connect(typeof SharedWorker !== 'undefined');
  return {
    addEventListener: (type, listener) => events.addEventListener(type, listener),
    close: () => stop(),
  };
}
