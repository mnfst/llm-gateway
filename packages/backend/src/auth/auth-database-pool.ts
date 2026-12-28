import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { optionalPositiveInteger } from '../config/env.util';

const DEFAULT_DATABASE_URL = 'postgresql://myuser:mypassword@localhost:5432/mydatabase';

const logger = new Logger('AuthDatabasePool');

/**
 * The connection pool Better Auth runs on, separate from the TypeORM one.
 *
 * Leaf module: nothing here imports Better Auth, so the unit suite (which
 * cannot load that ESM-only package) covers it with the real `pg` driver.
 */
export function createAuthDatabasePool(env: NodeJS.ProcessEnv = process.env): Pool {
  const pool = new Pool({
    connectionString: env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL,
    // Cap Better Auth's own pool (separate from the TypeORM pool) so the two
    // connection pools don't jointly exhaust Postgres's max_connections. Auth
    // traffic is light relative to ingest, hence a smaller default than the app
    // pool. Idle connections are reaped after 30s to free server-side slots.
    max: optionalPositiveInteger(env['AUTH_DB_POOL_MAX']) ?? 5,
    idleTimeoutMillis: 30000,
  });

  // Node exits on an 'error' event nobody listens to, and `pg` emits one when
  // Postgres closes a connection (restart, failover, crash). The pool has
  // already dropped that connection and opens a new one on the next query, so
  // there is nothing to do but say so. Log the message and code only: the
  // error object carries the client, with its connection settings.
  pool.on('error', (error: Error & { code?: string }) => {
    const code = error.code ? ` (${error.code})` : '';
    logger.warn(
      `Lost an idle database connection: ${error.message}${code}. The next query opens a new one.`,
    );
  });
  // The pool only listens to idle connections. One that is lost while a query
  // runs emits on the client itself; that query rejects, so its caller reports
  // the failure and this listener only has to exist.
  pool.on('connect', (client) => {
    client.on('error', () => undefined);
  });

  return pool;
}
