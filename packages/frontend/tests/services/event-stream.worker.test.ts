import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeEventSource extends EventTarget {
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = 1;
  constructor(public url: string) {
    super();
    FakeEventSource.all.push(this);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  fail(readyState: number) {
    this.readyState = readyState;
    this.dispatchEvent(new Event('error'));
  }
}

class FakePort extends EventTarget {
  received: string[] = [];
  start = vi.fn();
  postMessage(message: string) {
    this.received.push(message);
  }
  send(data: string) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

const sources = FakeEventSource.all;
const last = () => sources.at(-1)!;

describe('event stream worker', () => {
  let connect: (event: unknown) => void;

  function openTab() {
    const port = new FakePort();
    connect({ ports: [port] });
    port.send('hello');
    return port;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    sources.length = 0;
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.resetModules();
    const listen = vi.spyOn(self, 'addEventListener').mockImplementation(() => {});
    await import('../../src/services/event-stream.worker');
    connect = listen.mock.calls.find(([type]) => type === 'connect')![1] as typeof connect;
    listen.mockRestore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('opens one connection for all tabs and gives each of them every event', () => {
    const tabs = [openTab(), openTab(), openTab()];
    expect(sources.map((s) => s.url)).toEqual(['/api/v1/events']);
    for (const type of ['ping', 'message', 'agent', 'routing', 'mcp'])
      last().dispatchEvent(new Event(type));
    for (const tab of tabs) {
      expect(tab.received).toEqual(['ready', 'ping', 'message', 'agent', 'routing', 'mcp']);
    }
  });

  it('answers a repeated hello without delivering events twice', () => {
    const tab = openTab();
    tab.send('hello');
    last().dispatchEvent(new Event('agent'));
    expect(tab.received).toEqual(['ready', 'ready', 'agent']);
    expect(sources).toHaveLength(1);
  });

  it('keeps the connection until the last tab leaves', () => {
    const [first, second] = [openTab(), openTab()];
    first.send('bye');
    last().dispatchEvent(new Event('agent'));
    expect(first.received).toEqual(['ready']);
    expect(second.received).toEqual(['ready', 'agent']);
    second.send('bye');
    expect(last().readyState).toBe(FakeEventSource.CLOSED);
    openTab();
    expect(sources).toHaveLength(2);
  });

  it('leaves a dropped connection to the browser, which reconnects by itself', () => {
    openTab();
    last().fail(0);
    vi.advanceTimersByTime(120_000);
    expect(sources).toHaveLength(1);
    expect(last().readyState).not.toBe(FakeEventSource.CLOSED);
  });

  it('retries with a growing delay after an HTTP error, and starts over once connected', () => {
    openTab();
    for (const delay of [3_000, 6_000, 12_000, 24_000, 48_000, 60_000, 60_000]) {
      const before = sources.length;
      last().fail(2);
      vi.advanceTimersByTime(delay - 1);
      expect(sources).toHaveLength(before);
      vi.advanceTimersByTime(1);
      expect(sources).toHaveLength(before + 1);
    }
    last().dispatchEvent(new Event('open'));
    const before = sources.length;
    last().fail(2);
    vi.advanceTimersByTime(3_000);
    expect(sources).toHaveLength(before + 1);
  });

  it('retries at once when a tab joins, and only once', () => {
    openTab();
    last().fail(2);
    openTab();
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(120_000);
    expect(sources).toHaveLength(2);
  });

  it('stops retrying when the last tab leaves', () => {
    const tab = openTab();
    last().fail(2);
    tab.send('bye');
    vi.advanceTimersByTime(120_000);
    expect(sources).toHaveLength(1);
    // The next tab starts from the short delay again.
    openTab();
    last().fail(2);
    vi.advanceTimersByTime(3_000);
    expect(sources).toHaveLength(3);
  });

  it('ignores an error of a connection it already closed', () => {
    const tab = openTab();
    const old = last();
    tab.send('bye');
    old.fail(2);
    vi.advanceTimersByTime(120_000);
    expect(sources).toHaveLength(1);
  });
});
