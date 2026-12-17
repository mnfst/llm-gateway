import { BASE_URL_ENV, RUN_ID_ENV, workerDatabaseUrl } from './e2e-database';

// Runs before each e2e file: point it at this worker's own database.
const baseUrl = process.env[BASE_URL_ENV];
const runId = process.env[RUN_ID_ENV];
if (baseUrl && runId) {
  process.env['DATABASE_URL'] = workerDatabaseUrl(
    baseUrl,
    runId,
    Number(process.env['JEST_WORKER_ID'] ?? 1),
  );
}
