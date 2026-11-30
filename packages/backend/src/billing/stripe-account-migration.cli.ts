import 'dotenv/config';
import { DataSource } from 'typeorm';

import {
  describeStripeAccountMigration,
  planStripeAccountMigration,
  type SqlRunner,
} from './stripe-account-migration';

/**
 * Prints what migration 1803300000000 changes when the deploy switches to the
 * Buddyweb Stripe account. It only reads: the migration is the one writer.
 *
 *   npm run billing:migrate-stripe-account --workspace=packages/backend
 *
 * Reads the database from MIGRATION_DATABASE_URL, then DATABASE_URL. Compare
 * the customer ids it lists with the customers copied to the Buddyweb account.
 */

export interface MainDeps {
  env?: NodeJS.ProcessEnv;
  logger?: { log: (message: string) => void };
  connect?: (url: string) => Promise<SqlRunner & { close(): Promise<void> }>;
}

export function resolveDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const url = env['MIGRATION_DATABASE_URL']?.trim() || env['DATABASE_URL']?.trim();
  if (!url) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL');
  return url;
}

async function connectPostgres(url: string) {
  const dataSource = new DataSource({ type: 'postgres', url, extra: { max: 1 } });
  await dataSource.initialize();
  return {
    query: <T>(sql: string, params?: unknown[]) => dataSource.query(sql, params) as Promise<T>,
    close: () => dataSource.destroy(),
  };
}

export async function main(deps: MainDeps = {}): Promise<void> {
  const logger = deps.logger ?? console;
  const db = await (deps.connect ?? connectPostgres)(resolveDatabaseUrl(deps.env ?? process.env));
  try {
    const plan = await planStripeAccountMigration(db);
    logger.log('Stripe account migration (preview, nothing is written)');
    for (const line of describeStripeAccountMigration(plan)) logger.log(line);
  } finally {
    await db.close();
  }
}

/* istanbul ignore next -- process entry point */
if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
