/**
 * A caller who disconnects before the first token of a streaming answer is a
 * cancellation, not a provider failure. Drives real requests over a socket the
 * test closes, and asserts on the rows in `requests` and `agent_messages` and on
 * the calls that reached the stubbed provider.
 */
import { INestApplication } from '@nestjs/common';
import { request as httpRequest } from 'http';
import type { AddressInfo } from 'net';
import { DataSource } from 'typeorm';
import {
  createTestApp,
  TEST_AGENT_ID,
  TEST_OTLP_KEY,
  TEST_TENANT_ID,
  TEST_USER_ID,
} from './helpers';
import { encrypt, getEncryptionSecret } from '../src/common/utils/crypto.util';
import { RoutingCacheService } from '../src/routing/routing-core/routing-cache.service';

const PROVIDER_HOST = 'api.deepseek.com';
const PROVIDER_ROW = 'up-caller-left';
const MODELS = ['first-model', 'second-model', 'third-model'];

/** What the stubbed provider does. `slow-error` is a 500 whose body never ends. */
type Behaviour = 'silent' | 'broken' | 'answers' | 'slow-error';

let app: INestApplication;
let ds: DataSource;
let port: number;
let originalFetch: typeof global.fetch;
let behaviour: Record<string, Behaviour> = {};
let calls: { model: string; signal: AbortSignal }[] = [];

function providerStream(kind: Behaviour, signal: AbortSignal): ReadableStream<Uint8Array> {
  const encode = (text: string) => new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      // A real fetch body errors with the abort reason too.
      signal.addEventListener('abort', () => controller.error(signal.reason));
      if (kind === 'silent' || kind === 'slow-error') return;
      if (kind === 'broken') {
        controller.error(new TypeError('terminated'));
        return;
      }
      const chunk = { choices: [{ index: 0, delta: { content: 'hi' }, finish_reason: 'stop' }] };
      controller.enqueue(encode(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`));
      controller.close();
    },
  });
}

async function setFallbacks(models: string[]): Promise<void> {
  await ds.query(`UPDATE tier_assignments SET fallback_routes = $1::jsonb WHERE agent_id = $2`, [
    JSON.stringify(models.map((model) => ({ provider: 'deepseek', authType: 'api_key', model }))),
    TEST_AGENT_ID,
  ]);
  app.get(RoutingCacheService).invalidateAgent(TEST_AGENT_ID);
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await ds.query(
    `INSERT INTO tenant_providers
       (id, tenant_id, created_by_user_id, agent_id, provider, auth_type, api_key_encrypted, is_active, connected_at, updated_at, key_prefix, cached_models)
     VALUES ($1,$2,$3,$4,'deepseek','api_key',$5,true,now(),now(),'sk-fake',$6)`,
    [
      PROVIDER_ROW,
      TEST_TENANT_ID,
      TEST_USER_ID,
      TEST_AGENT_ID,
      encrypt('fake-provider-key', getEncryptionSecret()),
      JSON.stringify(
        MODELS.map((id) => ({
          id,
          displayName: id,
          provider: 'deepseek',
          authType: 'api_key',
          contextWindow: 128000,
          inputPricePerToken: 0.000001,
          outputPricePerToken: 0.000001,
          qualityScore: 3,
        })),
      ),
    ],
  );
  await ds.query(
    `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1,$2)`,
    [TEST_AGENT_ID, PROVIDER_ROW],
  );
  await ds.query(
    `INSERT INTO tier_assignments
       (id, agent_id, tier, override_route, auto_assigned_route, fallback_routes, updated_at)
     VALUES ('tier-caller-left',$1,'default',$2::jsonb,NULL,'[]'::jsonb,now())
     ON CONFLICT (agent_id, tier) DO UPDATE SET override_route = EXCLUDED.override_route`,
    [
      TEST_AGENT_ID,
      JSON.stringify({ provider: 'deepseek', authType: 'api_key', model: MODELS[0] }),
    ],
  );
  await ds.query(`UPDATE agents SET complexity_routing_enabled = false WHERE id = $1`, [
    TEST_AGENT_ID,
  ]);

  originalFetch = global.fetch;
  global.fetch = (async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url).hostname !== PROVIDER_HOST) return originalFetch(input, init);
    const { model } = JSON.parse(String(init?.body)) as { model: string };
    const signal = init!.signal!;
    signal.throwIfAborted();
    calls.push({ model, signal });
    return new Response(providerStream(behaviour[model] ?? 'answers', signal), {
      status: behaviour[model] === 'slow-error' ? 500 : 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as typeof fetch;

  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
}, 60000);

afterAll(async () => {
  if (originalFetch) global.fetch = originalFetch;
  if (app) await app.close();
});

beforeEach(async () => {
  calls = [];
  behaviour = {};
  await ds.query(`DELETE FROM agent_messages WHERE agent_id = $1`, [TEST_AGENT_ID]);
  await ds.query(`DELETE FROM requests WHERE agent_id = $1`, [TEST_AGENT_ID]);
});

async function waitFor<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return read();
}

const BODIES = {
  '/v1/chat/completions': { messages: [{ role: 'user', content: 'ping' }] },
  '/v1/responses': { input: 'ping' },
  '/v1/messages': { max_tokens: 64, messages: [{ role: 'user', content: 'ping' }] },
};
type Surface = keyof typeof BODIES;

/** Send a streaming request; `leaveAt` closes the socket once that model was called. */
async function stream(path: Surface, leaveAt?: string): Promise<void> {
  const payload = JSON.stringify({ model: 'auto', stream: true, ...BODIES[path] });
  await new Promise<void>((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        agent: false,
        headers: {
          authorization: `Bearer ${TEST_OTLP_KEY}`,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => res.resume().on('end', resolve).on('close', resolve),
    );
    req.on('error', () => (leaveAt ? resolve() : reject(new Error('request failed'))));
    req.end(payload);
    if (leaveAt) {
      void waitFor(() => calls.some((call) => call.model === leaveAt), Boolean).then(() =>
        setTimeout(() => req.destroy(), 50),
      );
    }
  });
}

interface Outcome {
  request: string;
  attempts: { model: string; status: string; origin: string | null }[];
}

async function outcome(): Promise<Outcome> {
  const read = async (): Promise<Outcome> => {
    const requests = await ds.query(`SELECT status FROM requests WHERE agent_id = $1`, [
      TEST_AGENT_ID,
    ]);
    const attempts = await ds.query(
      `SELECT model, status, error_origin AS origin FROM agent_messages
        WHERE agent_id = $1 ORDER BY attempt_number`,
      [TEST_AGENT_ID],
    );
    return { request: requests.map((r: { status: string }) => r.status).join(), attempts };
  };
  return waitFor(
    read,
    (o) =>
      o.request !== '' &&
      o.request !== 'pending' &&
      o.attempts.every(({ status }) => status !== 'pending'),
  );
}

const cancelled = (model: string) => ({ model, status: 'cancelled', origin: null });
const failed = (model: string) => ({ model, status: 'failed', origin: 'provider' });

describe('caller leaves before the first token (e2e)', () => {
  describe.each(Object.keys(BODIES) as Surface[])('POST %s', (path) => {
    it('records a cancellation when no fallback is configured', async () => {
      await setFallbacks([]);
      behaviour = { 'first-model': 'silent' };

      await stream(path, 'first-model');

      expect(await outcome()).toEqual({
        request: 'cancelled',
        attempts: [cancelled('first-model')],
      });
      expect(calls[0]!.signal.aborted).toBe(true);
    });

    it('starts no fallback', async () => {
      await setFallbacks(['second-model']);
      behaviour = { 'first-model': 'silent' };

      await stream(path, 'first-model');

      expect(await outcome()).toEqual({
        request: 'cancelled',
        attempts: [cancelled('first-model')],
      });
      expect(calls.map((call) => call.model)).toEqual(['first-model']);
    });

    it('keeps the failures that came before the caller left', async () => {
      await setFallbacks(['second-model', 'third-model']);
      behaviour = { 'first-model': 'broken', 'second-model': 'broken', 'third-model': 'silent' };

      await stream(path, 'third-model');

      expect(await outcome()).toEqual({
        request: 'cancelled',
        attempts: [failed('first-model'), failed('second-model'), cancelled('third-model')],
      });
      expect(calls).toHaveLength(3);
    });

    it('keeps a provider error whose body was still loading', async () => {
      await setFallbacks(['second-model']);
      behaviour = { 'first-model': 'slow-error' };

      await stream(path, 'first-model');

      expect(await outcome()).toEqual({
        request: 'cancelled',
        attempts: [failed('first-model')],
      });
      expect(calls).toHaveLength(1);
    });

    it('still falls back from a broken stream while the caller waits', async () => {
      await setFallbacks(['second-model']);
      behaviour = { 'first-model': 'broken' };

      await stream(path);

      expect(await outcome()).toEqual({
        request: 'success',
        attempts: [
          failed('first-model'),
          { model: 'second-model', status: 'success', origin: null },
        ],
      });
    });
  });
});
