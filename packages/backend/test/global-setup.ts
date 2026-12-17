import { randomBytes } from 'crypto';
import { Client } from 'pg';
import {
  BASE_URL_ENV,
  DEFAULT_DATABASE_URL,
  RUN_ID_ENV,
  maintenanceUrl,
  workerDatabaseName,
} from './e2e-database';

interface JestGlobalConfig {
  maxWorkers: number;
}

/** Creates one empty database per Jest worker. Workers inherit the env set here. */
export default async function globalSetup(globalConfig: JestGlobalConfig): Promise<void> {
  const baseUrl = process.env['DATABASE_URL'] || DEFAULT_DATABASE_URL;
  const runId = randomBytes(4).toString('hex');
  process.env[BASE_URL_ENV] = baseUrl;
  process.env[RUN_ID_ENV] = runId;

  const client = new Client({ connectionString: maintenanceUrl(baseUrl) });
  await client.connect();
  try {
    for (let worker = 1; worker <= Math.max(1, globalConfig.maxWorkers); worker++) {
      await client.query(`CREATE DATABASE "${workerDatabaseName(baseUrl, runId, worker)}"`);
    }
  } finally {
    await client.end();
  }
}
