/**
 * Shared by the workflow e2e specs: the backend booted with one routable key,
 * its HTTP callers, and small readers of what a request left in the database.
 * The outside world is stubbed in `workflow-stubs.ts`.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import type { WorkflowDefinition, WorkflowNode, WorkflowRunResult } from 'manifest-shared';
import {
  createTestApp,
  TEST_AGENT_ID,
  TEST_API_KEY,
  TEST_OTLP_KEY,
  TEST_TENANT_ID,
} from './helpers';
import { PricingSyncService } from '../src/database/pricing-sync.service';
import { ModelPricingCacheService } from '../src/model-prices/model-pricing-cache.service';
import { ModelDiscoveryService } from '../src/model-discovery/model-discovery.service';
import { RoutingCacheService } from '../src/routing/routing-core/routing-cache.service';

export * from './workflow-stubs';

export const AGENT_NAME = 'test-agent';

/** The backend with `test-agent` routed to one OpenAI model, as message-log-completeness does. */
export async function bootWorkflowApp(): Promise<{ app: INestApplication; ds: DataSource }> {
  const app = await createTestApp();
  const ds = app.get(DataSource);
  const price = { input: 0.00000015, output: 0.0000006, contextWindow: 128000 };
  (app.get(PricingSyncService).getAll() as Map<string, typeof price>).set(
    'openai/gpt-4o-mini',
    price,
  );
  await app.get(ModelPricingCacheService).reload();
  await owner(app, 'post', `/api/v1/routing/${AGENT_NAME}/providers`)
    .send({ provider: 'openai', apiKey: 'sk-fake-test-key' })
    .expect(201);
  const model = {
    id: 'gpt-4o-mini',
    displayName: 'gpt-4o-mini',
    provider: 'openai',
    contextWindow: 128000,
    inputPricePerToken: price.input,
    outputPricePerToken: price.output,
    capabilityReasoning: false,
    capabilityCode: true,
    qualityScore: 2,
  };
  await ds.query(
    `UPDATE tenant_providers SET cached_models = $1 WHERE tenant_id = $2 AND provider = 'openai'`,
    [JSON.stringify([model]), TEST_TENANT_ID],
  );
  app.get(ModelDiscoveryService).invalidate(TEST_AGENT_ID);
  const route = JSON.stringify({ provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' });
  for (const tier of ['simple', 'standard', 'complex', 'reasoning', 'default']) {
    await ds.query(
      `INSERT INTO tier_assignments (id, agent_id, tier, override_route, updated_at)
       VALUES ($1,$2,$3,$4::jsonb, now())
       ON CONFLICT (agent_id, tier) DO UPDATE SET override_route = EXCLUDED.override_route`,
      [`tier-${tier}-workflow`, TEST_AGENT_ID, tier, route],
    );
  }
  forgetRouting(app);
  return { app, ds };
}

/** What a change made straight in the database needs before the proxy sees it. */
export function forgetRouting(app: INestApplication, agentId = TEST_AGENT_ID): void {
  const cache = app.get(RoutingCacheService);
  cache.invalidateAgent(agentId);
  cache.invalidateTenant(TEST_TENANT_ID);
}

export async function closeApp(app: INestApplication): Promise<void> {
  const server = app.getHttpServer();
  if (server.listening) await new Promise<void>((done) => server.close(() => done()));
  await app.close();
}

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** A dashboard call of the account that owns `test-agent`, or of `userId`'s own account. */
export function owner(
  app: INestApplication,
  method: Method,
  path: string,
  userId?: string,
): request.Test {
  const call = request(app.getHttpServer())[method](path).set('x-api-key', TEST_API_KEY);
  return userId ? call.set('x-test-user-id', userId) : call;
}

export interface CallerOptions {
  key?: string;
  path?: string;
  headers?: Record<string, string>;
}

/** A call to the proxy with an agent key. A streamed answer comes back as text. */
export function caller(
  app: INestApplication,
  body: Record<string, unknown>,
  options: CallerOptions = {},
): request.Test {
  const call = request(app.getHttpServer())
    .post(options.path ?? '/v1/chat/completions')
    .set('Authorization', `Bearer ${options.key ?? TEST_OTLP_KEY}`);
  for (const [name, value] of Object.entries(options.headers ?? {})) call.set(name, value);
  return call.send(body);
}

export const says = (content: string, extra: Record<string, unknown> = {}) => ({
  model: 'auto',
  messages: [{ role: 'user', content }],
  ...extra,
});

/** The text of a Chat Completions stream, as an SDK would put it together. */
export function streamedText(raw: string): string {
  return raw
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map(
      (line) => JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> },
    )
    .map((event) => event.choices?.[0]?.delta?.content ?? '')
    .join('');
}

/** Saves the workflow of a key: from then on it runs on every request of the key. */
export async function saveWorkflow(
  app: INestApplication,
  definition: WorkflowDefinition,
  agentName = AGENT_NAME,
): Promise<void> {
  await owner(app, 'put', `/api/v1/routing/${agentName}/workflow`).send({ definition }).expect(200);
}

/** Deletes the saved workflow of a key: it is served by its routing again. */
export async function deleteWorkflow(app: INestApplication, agentName = AGENT_NAME): Promise<void> {
  await owner(app, 'delete', `/api/v1/routing/${agentName}/workflow`).expect(200);
}

export const workflow = (...nodes: WorkflowNode[]): WorkflowDefinition => ({
  version: 1,
  start: 'start',
  nodes,
});
export const start = (next: string | null): WorkflowNode => ({
  id: 'start',
  type: 'start',
  label: 'Request',
  outputs: { next },
});
/** A Model step: the default route of the key, or the custom tier `tier`. */
export const model = (
  next: string | null = null,
  id = 'model',
  tier: string | null = null,
): WorkflowNode => ({
  id,
  type: 'inference',
  label: id === 'model' ? 'Model' : id,
  source: tier ? 'tier' : 'routing',
  tier,
  metadata: {},
  outputs: { next },
});
export const block = (id: string, message: string): WorkflowNode => ({
  id,
  type: 'block',
  label: id,
  message,
  outputs: {},
});

export interface RequestRow {
  id: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  error_origin: string | null;
}

export async function requestRows(ds: DataSource, tenantId = TEST_TENANT_ID) {
  return ds.query<RequestRow[]>(
    `SELECT id, status, error_code, error_message, error_origin FROM requests
     WHERE tenant_id = $1 ORDER BY timestamp`,
    [tenantId],
  );
}

export interface AttemptRow {
  status: string;
  provider: string | null;
  error_code: string | null;
}

/** The `agent_messages` rows, once there are `count` of them: they are written after the request row. */
export function attemptRows(ds: DataSource, count = 0): Promise<AttemptRow[]> {
  const read = () =>
    ds.query<AttemptRow[]>(
      `SELECT status, provider, error_code FROM agent_messages
       WHERE tenant_id = $1 ORDER BY timestamp`,
      [TEST_TENANT_ID],
    );
  return waitFor(read, (rows) => rows.length >= count);
}

export async function runResults(ds: DataSource, agentId = TEST_AGENT_ID) {
  const rows = await ds.query<Array<{ request_id: string | null; result: WorkflowRunResult }>>(
    `SELECT request_id, result FROM workflow_runs WHERE agent_id = $1 ORDER BY created_at`,
    [agentId],
  );
  return rows;
}

/** Polls until `done` says so. Returns the last value read: the caller's assertions report a timeout. */
export async function waitFor<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * The request rows once the recorders are done: `count` rows, none pending.
 * The recorders run after the response, so the rows are polled for.
 */
export function settledRequests(ds: DataSource, count: number): Promise<RequestRow[]> {
  return waitFor(
    () => requestRows(ds),
    (rows) => rows.length >= count && rows.every((row) => row.status !== 'pending'),
  );
}

/**
 * The Requests whose answer a step stopped or held back. Such a Request is
 * written twice: as the success its Attempt is, then as failed with what the
 * caller got. Reading between the two would find it a success.
 */
export function withheldRequests(ds: DataSource, count: number): Promise<RequestRow[]> {
  return waitFor(
    () => requestRows(ds),
    (rows) => rows.length >= count && rows.every((row) => row.status === 'failed'),
  );
}

/** Deletes what the requests of a test left, once nothing is still being written. */
export async function clearTraffic(ds: DataSource): Promise<void> {
  // Every request ends with a row in `agent_messages`, written last.
  const unfinished = (): Promise<Array<{ id: string }>> =>
    ds.query(
      `SELECT r.id FROM requests r WHERE r.tenant_id = $1 AND (r.status = 'pending'
         OR NOT EXISTS (SELECT 1 FROM agent_messages m WHERE m.request_id = r.id))`,
      [TEST_TENANT_ID],
    );
  await waitFor(unfinished, (rows) => rows.length === 0, 5_000);
  // A run is written when its response closes, a moment after the answer.
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (const table of ['workflow_reviews', 'workflow_runs', 'agent_messages', 'requests']) {
    await ds.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [TEST_TENANT_ID]);
  }
}
