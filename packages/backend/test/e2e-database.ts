/**
 * Per-worker databases for the e2e suite.
 *
 * Every e2e file drops and recreates its schema, so two files sharing one
 * database cannot run at the same time. Each Jest worker gets its own
 * database instead, which lets the suite run in parallel. The run id keeps
 * concurrent runs (several local checkouts, one Postgres container) apart,
 * and keeps the suite off the dev database named in packages/backend/.env.
 */
export const DEFAULT_DATABASE_URL = 'postgresql://myuser:mypassword@localhost:5432/mydatabase';
export const BASE_URL_ENV = 'E2E_BASE_DATABASE_URL';
export const RUN_ID_ENV = 'E2E_DATABASE_RUN_ID';

export function workerDatabaseName(baseUrl: string, runId: string, workerId: number): string {
  const baseName = new URL(baseUrl).pathname.replace(/^\//, '') || 'manifest';
  return `${baseName}_e2e_${runId}_w${workerId}`;
}

export function workerDatabaseUrl(baseUrl: string, runId: string, workerId: number): string {
  const url = new URL(baseUrl);
  url.pathname = `/${workerDatabaseName(baseUrl, runId, workerId)}`;
  return url.toString();
}

/** URL of the server's maintenance database, used to create and drop the worker databases. */
export function maintenanceUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.pathname = '/postgres';
  return url.toString();
}
