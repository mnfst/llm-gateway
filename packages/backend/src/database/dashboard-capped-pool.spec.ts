import { EventEmitter } from 'node:events';
import type { PoolClient } from 'pg';
import {
  DashboardCappedPool,
  dashboardConnectionLimit,
  runAsDashboardRead,
} from './dashboard-capped-pool';

let failConnect = false;

class FakeClient extends EventEmitter {
  _queryable = true;
  connect(done: (err?: Error) => void) {
    setImmediate(() => done(failConnect ? new Error('database is down') : undefined));
  }
  end(done?: () => void) {
    done?.();
  }
}

const createPool = (max: number) =>
  new DashboardCappedPool({ max, idleTimeoutMillis: 0, Client: FakeClient } as never);
/** Enough event loop turns for every queued connect, failed or not, to finish. */
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
};

/** Ask for `count` connections and collect the ones handed out so far. */
function take(pool: DashboardCappedPool, count: number, dashboard: boolean) {
  const taken: PoolClient[] = [];
  const failed: Error[] = [];
  const ask = () => {
    for (let i = 0; i < count; i++) {
      void pool.connect().then(
        (client) => taken.push(client),
        (error: Error) => failed.push(error),
      );
    }
  };
  if (dashboard) runAsDashboardRead(ask);
  else ask();
  return { taken, failed };
}

describe('DashboardCappedPool', () => {
  beforeEach(() => {
    failConnect = false;
  });

  it.each([
    [1, 1],
    [2, 1],
    [5, 4],
    [10, 8],
    [40, 32],
  ])('lets dashboard reads hold part of a pool of %i: %i', (max, limit) => {
    expect(dashboardConnectionLimit(max)).toBe(limit);
  });

  it('keeps connections for agent traffic while dashboard reads are stuck', async () => {
    const pool = createPool(10);
    const dashboard = take(pool, 30, true);
    await settle();
    expect(dashboard.taken).toHaveLength(8);

    const agents = take(pool, 2, false);
    await settle();
    expect(agents.taken).toHaveLength(2);
    expect(pool.totalCount).toBe(10);
  });

  it('gives agent traffic the whole pool when no dashboard is open', async () => {
    const pool = createPool(10);
    const agents = take(pool, 10, false);
    await settle();
    expect(agents.taken).toHaveLength(10);
  });

  it('runs every waiting read in turn and reuses the connections', async () => {
    const pool = createPool(10);
    const dashboard = take(pool, 20, true);
    for (let released = 0; released < 20; released++) {
      await settle();
      expect(dashboard.taken.length).toBe(Math.min(20, released + 8));
      dashboard.taken[released].release();
    }
    await settle();
    expect(pool.totalCount).toBe(8);

    // Nothing leaked: the full share is available again, and no more than that.
    const next = take(pool, 9, true);
    await settle();
    expect(next.taken).toHaveLength(8);
  });

  it('frees the slot of a connection that broke while in use', async () => {
    const pool = createPool(2);
    const dashboard = take(pool, 2, true);
    await settle();
    expect(dashboard.taken).toHaveLength(1);
    dashboard.taken[0].release(new Error('connection lost'));
    await settle();
    expect(dashboard.taken).toHaveLength(2);
  });

  it('fails every waiting read, then recovers, when the database is down', async () => {
    const pool = createPool(10);
    failConnect = true;
    const down = take(pool, 20, true);
    await settle();
    expect(down.failed).toHaveLength(20);

    failConnect = false;
    const up = take(pool, 20, true);
    await settle();
    expect(up.taken).toHaveLength(8);
  });

  it('does not count agent connections against the dashboard', async () => {
    const pool = createPool(10);
    const agents = take(pool, 2, false);
    await settle();
    agents.taken.forEach((client) => client.release());
    const dashboard = take(pool, 10, true);
    await settle();
    expect(dashboard.taken).toHaveLength(8);
  });
});
