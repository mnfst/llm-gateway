import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openEventStream } from '../../src/services/event-stream';
import { STREAM_EVENTS } from '../../src/services/event-stream-types';

const TIMEOUT_MS = 10_000;

class FakePort extends EventTarget {
  sent: string[] = [];
  closed = false;
  start = vi.fn();
  postMessage(message: string) {
    this.sent.push(message);
  }
  close() {
    this.closed = true;
  }
  receive(data: string) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  port = new FakePort();
  constructor(
    public url: string,
    public options: { name: string; type: string },
  ) {
    super();
    FakeWorker.all.push(this);
  }
}

class FakeEventSource extends EventTarget {
  static all: FakeEventSource[] = [];
  close = vi.fn();
  constructor(public url: string) {
    super();
    FakeEventSource.all.push(this);
  }
}

const worker = (index = 0) => FakeWorker.all[index]!;

function showTab(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Opens a stream that reports every event to `onEvent`; returns its close. */
function open(onEvent: (type: string) => void) {
  const stream = openEventStream('s1');
  for (const type of STREAM_EVENTS) stream.addEventListener(type, () => onEvent(type));
  return () => stream.close();
}

describe('openEventStream', () => {
  let onEvent: ReturnType<typeof vi.fn>;
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeWorker.all = [];
    FakeEventSource.all = [];
    vi.stubGlobal('SharedWorker', FakeWorker);
    vi.stubGlobal('EventSource', FakeEventSource);
    onEvent = vi.fn();
    stop = () => {};
  });

  afterEach(() => {
    stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('joins the worker of this session and opens no connection of its own', () => {
    stop = open(onEvent);
    expect(worker().options).toEqual({ type: 'module', name: 'manifest-events-s1' });
    expect(worker().port.sent).toEqual(['hello']);
    worker().port.receive('ready');
    vi.advanceTimersByTime(TIMEOUT_MS * 2);
    expect(FakeEventSource.all).toHaveLength(0);
  });

  it('passes every event type through, but not the ready answer', () => {
    stop = open(onEvent);
    for (const type of ['ready', 'ping', 'message', 'agent', 'routing', 'mcp'])
      worker().port.receive(type);
    expect(onEvent.mock.calls).toEqual([['ping'], ['message'], ['agent'], ['routing'], ['mcp']]);
  });

  it('says bye and stops listening when the tab leaves', () => {
    open(onEvent)();
    expect(worker().port.sent).toEqual(['hello', 'bye']);
    expect(worker().port.closed).toBe(true);
    showTab('visible');
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    vi.advanceTimersByTime(120_000);
    expect(worker().port.sent).toEqual(['hello', 'bye']);
    expect(FakeEventSource.all).toHaveLength(0);
  });

  it('opens its own connection when the browser has no SharedWorker', () => {
    vi.stubGlobal('SharedWorker', undefined);
    const close = open(onEvent);
    const [source] = FakeEventSource.all;
    expect(source!.url).toBe('/api/v1/events');
    for (const type of ['ping', 'message', 'agent', 'routing', 'mcp'])
      source!.dispatchEvent(new Event(type));
    expect(onEvent.mock.calls).toEqual([['ping'], ['message'], ['agent'], ['routing'], ['mcp']]);
    close();
    expect(source!.close).toHaveBeenCalled();
  });

  it('opens its own connection when creating the worker throws', () => {
    vi.stubGlobal(
      'SharedWorker',
      vi.fn(function () {
        throw new Error('SecurityError');
      }),
    );
    stop = open(onEvent);
    expect(FakeEventSource.all).toHaveLength(1);
  });

  it('opens its own connection when the worker script fails to load', () => {
    const close = open(onEvent);
    worker().dispatchEvent(new Event('error'));
    expect(worker().port.closed).toBe(true);
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeEventSource.all).toHaveLength(1);
    close();
    expect(FakeEventSource.all[0]!.close).toHaveBeenCalled();
  });

  it('opens its own connection when the worker never answers', () => {
    stop = open(onEvent);
    vi.advanceTimersByTime(TIMEOUT_MS - 1);
    expect(FakeEventSource.all).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.all).toHaveLength(1);
    // A late answer must not bring the shared stream back next to its own.
    showTab('visible');
    expect(worker().port.sent).toEqual(['hello', 'bye']);
  });

  it('starts the worker again when one that worked goes away', () => {
    stop = open(onEvent);
    worker().port.receive('ready');
    // No answer to the check a visible tab makes every 30 s.
    vi.advanceTimersByTime(30_000);
    expect(worker().port.sent).toEqual(['hello', 'hello']);
    expect(FakeWorker.all).toHaveLength(1);
    vi.advanceTimersByTime(TIMEOUT_MS);
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeEventSource.all).toHaveLength(0);
    worker(1).port.receive('agent');
    expect(onEvent).toHaveBeenCalledWith('agent');
  });

  it('gives up on a worker that dies right after it starts', () => {
    stop = open(onEvent);
    worker().port.receive('ready');
    worker().dispatchEvent(new Event('error'));
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeEventSource.all).toHaveLength(1);
  });

  it('leaves while the page is in the back/forward cache and rejoins after', () => {
    stop = open(onEvent);
    window.dispatchEvent(new Event('pagehide'));
    expect(worker().port.sent).toEqual(['hello', 'bye']);
    expect(worker().port.closed).toBe(false);
    window.dispatchEvent(new Event('pageshow'));
    expect(worker().port.sent).toEqual(['hello', 'bye', 'hello']);
  });

  it('checks the worker when the tab comes back, and restarts a dead one', () => {
    stop = open(onEvent);
    worker().port.receive('ready');
    showTab('hidden');
    expect(worker().port.sent).toEqual(['hello']);
    vi.advanceTimersByTime(60_000);
    showTab('visible');
    expect(worker().port.sent).toEqual(['hello', 'hello']);
    vi.advanceTimersByTime(TIMEOUT_MS);
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeEventSource.all).toHaveLength(0);
  });
});
