import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, type PoolClient, type PoolConfig } from 'pg';

type ConnectCallback = (
  err: Error | undefined,
  client: PoolClient | undefined,
  done: (release?: boolean | Error) => void,
) => void;

/**
 * Share of the pool dashboard reads may hold at once; the rest stays free for
 * `/v1`, whose queries take milliseconds. A smaller share makes the quick parts
 * of a page wait behind its slow ones.
 */
const DASHBOARD_SHARE = 0.8;

const dashboardReads = new AsyncLocalStorage<true>();

/** Every pool connection `read` takes, however deep, counts against the dashboard's share. */
export function runAsDashboardRead<T>(read: () => T): T {
  return dashboardReads.run(true, read);
}

/** 10 -> 8, 5 -> 4, 2 -> 1. A pool of one has nothing to reserve. */
export function dashboardConnectionLimit(poolMax: number): number {
  return Math.max(1, Math.floor(poolMax * DASHBOARD_SHARE));
}

/**
 * The app's one Postgres pool, with a cap on how many of its connections
 * dashboard reads hold at once. Agent traffic needs a connection before it can
 * call the provider, so a few slow analytics queries used to freeze `/v1`. The
 * pool size itself does not change: more connections would let more scans run
 * at once and exhaust Postgres.
 *
 * Dashboard reads over the cap wait here, in order, and not in the pool's own
 * queue. A read must not ask for a second connection while it holds one (inside
 * a transaction, pass its runner to every query): enough of them doing so at
 * once would wait on each other, exactly as they would on a full pool.
 */
export class DashboardCappedPool extends Pool {
  private readonly dashboardMax: number;
  private readonly dashboardClients = new Set<PoolClient>();
  private readonly dashboardQueue: Array<() => void> = [];
  private dashboardInUse = 0;

  constructor(config: PoolConfig) {
    super(config);
    this.dashboardMax = dashboardConnectionLimit(this.options.max);
    this.on('release', (_err, client) => {
      if (!this.dashboardClients.delete(client)) return;
      // The client is back in the pool only after this event: wait for that, so
      // the next read reuses it instead of opening another connection.
      queueMicrotask(() => this.freeDashboardSlot());
    });
  }

  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    if (!callback) {
      return new Promise((resolve, reject) => {
        this.connect((err, client) => (client ? resolve(client) : reject(err)));
      });
    }
    if (!dashboardReads.getStore()) return super.connect(callback);

    const take = () =>
      super.connect((err, client, done) => {
        if (client) this.dashboardClients.add(client);
        else this.freeDashboardSlot();
        callback(err, client, done);
      });
    if (this.dashboardInUse >= this.dashboardMax) {
      this.dashboardQueue.push(take);
      return;
    }
    this.dashboardInUse++;
    take();
  }

  /** Hand the slot to the read that waited longest, or give it back. */
  private freeDashboardSlot(): void {
    const next = this.dashboardQueue.shift();
    if (next) next();
    else this.dashboardInUse--;
  }
}
