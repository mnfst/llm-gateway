import { Client } from 'pg';
import { BASE_URL_ENV, RUN_ID_ENV, maintenanceUrl, workerDatabaseName } from './e2e-database';

interface JestGlobalConfig {
  maxWorkers: number;
}

/** Drops the per-worker databases created by global-setup.ts. */
export default async function globalTeardown(globalConfig: JestGlobalConfig): Promise<void> {
  const baseUrl = process.env[BASE_URL_ENV];
  const runId = process.env[RUN_ID_ENV];
  if (!baseUrl || !runId) return;

  const client = new Client({ connectionString: maintenanceUrl(baseUrl) });
  await client.connect();
  try {
    for (let worker = 1; worker <= Math.max(1, globalConfig.maxWorkers); worker++) {
      const name = workerDatabaseName(baseUrl, runId, worker);
      await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
  } finally {
    await client.end();
  }
}
