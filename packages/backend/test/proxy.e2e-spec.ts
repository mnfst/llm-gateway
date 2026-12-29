import { INestApplication } from '@nestjs/common';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import { DataSource } from 'typeorm';
import request from 'supertest';
import {
  createTestApp,
  TEST_OTLP_KEY,
  TEST_API_KEY,
  TEST_AGENT_ID,
  TEST_TENANT_ID,
} from './helpers';
import { RoutingCacheService } from '../src/routing/routing-core/routing-cache.service';
import { ModelDiscoveryService } from '../src/model-discovery/model-discovery.service';
import { ProxyMessageRecorder } from '../src/routing/proxy/proxy-message-recorder';
import {
  ModelsDevSyncService,
  type ModelsDevModelEntry,
} from '../src/database/models-dev-sync.service';

let app: INestApplication;
let ds: DataSource;

beforeAll(async () => {
  app = await createTestApp();

  ds = app.get(DataSource);

  // Connect OpenAI provider with a fake API key via API
  await request(app.getHttpServer())
    .post('/api/v1/routing/test-agent/providers')
    .set('x-api-key', TEST_API_KEY)
    .send({ provider: 'openai', apiKey: 'sk-fake-test-key' })
    .expect(201);

  // Seed discovered models on the provider record so tier auto-assign can pick them
  const models = JSON.stringify([
    {
      id: 'gpt-4o-mini',
      displayName: 'gpt-4o-mini',
      provider: 'openai',
      contextWindow: 128000,
      inputPricePerToken: 0.00000015,
      outputPricePerToken: 0.0000006,
      capabilityReasoning: false,
      capabilityCode: true,
      qualityScore: 2,
    },
  ]);
  await ds.query(
    `UPDATE tenant_providers SET cached_models = $1 WHERE tenant_id = $2 AND provider = $3`,
    [models, TEST_TENANT_ID, 'openai'],
  );

  // Model routing is user-controlled now (auto-assign was removed). Drop the
  // discovery cache so the just-seeded cached_models is visible, then pin
  // gpt-4o-mini on every scoring tier so the proxy always has a route, and
  // finally flush the routing caches.
  app.get(ModelDiscoveryService).invalidate(TEST_AGENT_ID);
  for (const tier of ['simple', 'standard', 'complex', 'reasoning', 'default']) {
    await ds.query(
      `INSERT INTO tier_assignments (id, agent_id, tier, override_route, updated_at)
       VALUES ($1,$2,$3,$4::jsonb, now())
       ON CONFLICT (agent_id, tier) DO UPDATE SET override_route = EXCLUDED.override_route`,
      [
        `tier-${tier}-proxy`,
        TEST_AGENT_ID,
        tier,
        JSON.stringify({ provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' }),
      ],
    );
  }
  const routingCache = app.get(RoutingCacheService);
  routingCache.invalidateAgent(TEST_AGENT_ID);
  routingCache.invalidateTenant(TEST_TENANT_ID);
}, 30000);

afterAll(async () => {
  await app.close();
});

const api = () => request(app.getHttpServer());
const bearer = (r: request.Test) => r.set('Authorization', `Bearer ${TEST_OTLP_KEY}`);

describe('Harness Overview during the provider attempt lifecycle', () => {
  const directModel = 'openai/gpt-4o-mini';

  async function expectVisible(id: string, range: string, status: string) {
    const query = { agent_name: 'test-agent', range };
    const [overview, requests] = await Promise.all([
      api().get('/api/v1/overview/details').query(query).set('x-api-key', TEST_API_KEY).expect(200),
      api().get('/api/v1/messages').query(query).set('x-api-key', TEST_API_KEY).expect(200),
    ]);
    expect(requests.body.items).toContainEqual(expect.objectContaining({ id, status }));
    expect(overview.body.recent_activity.some((row: { id: string }) => row.id === id)).toBe(true);
  }

  beforeAll(async () => {
    await app.listen(0, '127.0.0.1');
  });

  it.each([
    { model: directModel, outcome: 'success', pendingRange: '24h', terminalRange: '1h' },
    { model: directModel, outcome: 'failed', pendingRange: '7d', terminalRange: '90d' },
    { model: directModel, outcome: 'cancelled', pendingRange: '30d', terminalRange: '365d' },
    { model: 'auto', outcome: 'success', pendingRange: '6h', terminalRange: undefined },
  ])(
    'shows $model on the key Overview until $outcome',
    async ({ model, outcome, pendingRange, terminalRange }) => {
      let finishUpstream!: () => void;
      const upstream = new Promise<void>((resolve) => {
        finishUpstream = resolve;
      });
      let attemptReady!: (id: string) => void;
      const pendingId = new Promise<string>((resolve) => {
        attemptReady = resolve;
      });
      const recorder = app.get(ProxyMessageRecorder);
      const recordPending = recorder.recordPendingProviderAttempt.bind(recorder);
      const pending = jest
        .spyOn(recorder, 'recordPendingProviderAttempt')
        .mockImplementationOnce(async (ctx, requestId, attempt, start) => {
          const written = await recordPending(ctx, requestId, attempt, start);
          attemptReady(requestId);
          return written;
        });
      const fetchOriginal = global.fetch;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
        if (url !== 'https://api.openai.com/v1/chat/completions') return fetchOriginal(url, init);
        if (outcome === 'cancelled' && init?.signal) {
          init.signal.throwIfAborted();
          await once(init.signal, 'abort');
          init.signal.throwIfAborted();
        }
        await upstream;
        init?.signal?.throwIfAborted();
        if (outcome === 'failed') {
          return Response.json(
            { error: { message: 'Provider rejected request' } },
            { status: 400 },
          );
        }
        return Response.json({
          model: 'gpt-4o-mini',
          choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
        });
      });

      const client = new AbortController();
      const { port } = app.getHttpServer().address() as AddressInfo;
      const completion = fetchOriginal(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TEST_OTLP_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [{ role: 'user', content: 'ping' }],
        }),
        signal: client.signal,
      });
      try {
        const id = await Promise.race([
          pendingId,
          completion.then(({ status }) => {
            throw new Error(`Proxy finished early: HTTP ${status}`);
          }),
        ]);
        await expectVisible(id, pendingRange, 'pending');

        if (outcome === 'cancelled') {
          client.abort();
          await expect(completion).rejects.toHaveProperty('name', 'AbortError');
        } else {
          finishUpstream();
          const response = await completion;
          expect(response.status).toBe(outcome === 'success' ? 200 : 400);
          for (const name of ['tier', 'model', 'provider', 'confidence']) {
            expect(response.headers.get(`x-manifest-${name}`)).toBeTruthy();
          }
        }
        if (terminalRange) {
          // Terminal writers run after the HTTP client has received its result.
          let row: { status: string; routing_reason: string | null } | undefined;
          for (let attempt = 0; attempt < 100; attempt++) {
            [row] = await ds.query(
              'SELECT status, routing_reason FROM agent_messages WHERE request_id = $1',
              [id],
            );
            if (row?.status === outcome) break;
            await delay(10);
          }
          expect(row).toEqual({ status: outcome, routing_reason: 'direct' });
          await expectVisible(id, terminalRange, outcome);
        }
      } finally {
        if (outcome === 'cancelled') client.abort();
        finishUpstream();
        await completion.catch(() => undefined);
        pending.mockRestore();
        fetchSpy.mockRestore();
      }
    },
  );
});

describe('Proxy E2E — /v1/models', () => {
  it('rejects unauthenticated requests with HTTP 401', async () => {
    const res = await api().get('/v1/models').expect(401);

    expect(res.body.error.type).toBe('auth_error');
    expect(res.body.error.message).toContain('Missing the Authorization header');
  });

  it('accepts the agent key in the x-api-key header', async () => {
    const res = await api().get('/v1/models').set('x-api-key', TEST_OTLP_KEY).expect(200);

    expect(res.body.object).toBe('list');
  });

  it('lists the authenticated agent models using the OpenAI-compatible shape', async () => {
    // The models.dev catalogue loads from the network in the background, so pin
    // its answer: the seeded model has no stated window of its own, and a value
    // no default uses proves both entries read models.dev, auto as the floor.
    const lookup = jest
      .spyOn(app.get(ModelsDevSyncService), 'lookupModelCapabilities')
      .mockImplementation((provider, model) =>
        provider === 'openai' && model === 'gpt-4o-mini'
          ? ({ contextWindow: 111000 } as ModelsDevModelEntry)
          : null,
      );
    try {
      const res = await bearer(api().get('/v1/models')).expect(200);

      expect(res.body).toEqual({
        object: 'list',
        data: [
          { id: 'auto', object: 'model', created: 0, owned_by: 'manifest', context_length: 111000 },
          {
            id: 'openai/gpt-4o-mini',
            object: 'model',
            created: 0,
            owned_by: 'openai',
            context_length: 111000,
          },
        ],
      });
    } finally {
      lookup.mockRestore();
    }
  });
});

describe('Proxy E2E — /v1/messages', () => {
  it('rejects a request without a key with HTTP 401', async () => {
    const res = await api().post('/v1/messages').send({}).expect(401);

    expect(res.body.error.message).toContain('x-api-key');
  });

  it('authenticates the x-api-key header and never records its value', async () => {
    const marker = `x-api-key-${Date.now()}`;
    const res = await api()
      .post('/v1/messages')
      .set('x-api-key', TEST_OTLP_KEY)
      .set('x-test-marker', marker)
      .send({})
      .expect(400);

    expect(res.body.error.message).toContain('messages');
    // simple-json column: stored as text, so match the marker as a substring.
    const rows: { request_headers: string }[] = await ds.query(
      `SELECT request_headers FROM requests WHERE request_headers LIKE $1`,
      [`%${marker}%`],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].request_headers)).not.toHaveProperty('x-api-key');
    expect(rows[0].request_headers).not.toContain(TEST_OTLP_KEY);
  });
});

describe('Proxy E2E — /v1/chat/completions', () => {
  // Supertest doesn't set Accept by default, and these requests omit
  // `stream: true`, so the exception filter classifies them as non-chat
  // clients (curl/CI/monitor) and returns real HTTP statuses with a
  // structured error envelope.

  it('rejects unauthenticated requests with HTTP 401', async () => {
    const res = await api()
      .post('/v1/chat/completions')
      .send({ messages: [{ role: 'user', content: 'hello' }] })
      .expect(401);

    expect(res.body.error.type).toBe('auth_error');
    expect(res.body.error.message).toContain('Missing the Authorization header');
  });

  it('rejects unauthenticated Responses API requests with HTTP 401', async () => {
    const res = await api().post('/v1/responses').send({ input: 'hello' }).expect(401);

    expect(res.body.error.type).toBe('auth_error');
    expect(res.body.error.message).toContain('Missing the Authorization header');
  });

  it('returns the friendly envelope when the caller opts into SSE chat semantics', async () => {
    const res = await api()
      .post('/v1/chat/completions')
      .set('Accept', 'text/event-stream')
      .send({ messages: [{ role: 'user', content: 'hello' }] })
      .expect(200);

    expect(res.body.choices[0].message.content).toContain('Missing the Authorization header');
  });

  it('returns HTTP 400 when messages are missing', async () => {
    const res = await bearer(api().post('/v1/chat/completions')).send({}).expect(400);

    expect(res.body.error.type).toBe('invalid_request_error');
    expect(res.body.error.message).toContain('messages');
  });

  it('returns HTTP 400 when Responses API input is missing', async () => {
    const res = await bearer(api().post('/v1/responses')).send({}).expect(400);

    expect(res.body.error.type).toBe('invalid_request_error');
    expect(res.body.error.message).toContain('messages');
  });

  it('#2494 returns M101 when an auto route points at a disconnected provider', async () => {
    const staleRoute = JSON.stringify({
      provider: 'opencode-go',
      authType: 'api_key',
      model: 'glm-5.2',
    });
    const restoredRoute = JSON.stringify({
      provider: 'openai',
      authType: 'api_key',
      model: 'gpt-4o-mini',
    });
    const routingCache = app.get(RoutingCacheService);

    await ds.query(`UPDATE agents SET complexity_routing_enabled = false WHERE id = $1`, [
      TEST_AGENT_ID,
    ]);
    await ds.query(
      `UPDATE tier_assignments
       SET override_route = NULL, auto_assigned_route = $1::jsonb, fallback_routes = NULL
       WHERE agent_id = $2 AND tier = 'default'`,
      [staleRoute, TEST_AGENT_ID],
    );
    routingCache.invalidateAgent(TEST_AGENT_ID);
    routingCache.invalidateTenant(TEST_TENANT_ID);

    try {
      const res = await bearer(api().post('/v1/responses'))
        .send({ model: 'auto', input: 'Hello', store: false })
        .expect(200);
      const body = JSON.stringify(res.body);

      expect(body).toContain('M101');
      expect(body).not.toContain('M100');
      expect(body).not.toContain('opencode-go');
    } finally {
      await ds.query(`UPDATE agents SET complexity_routing_enabled = true WHERE id = $1`, [
        TEST_AGENT_ID,
      ]);
      await ds.query(
        `UPDATE tier_assignments
         SET override_route = $1::jsonb, auto_assigned_route = NULL, fallback_routes = NULL
         WHERE agent_id = $2 AND tier = 'default'`,
        [restoredRoute, TEST_AGENT_ID],
      );
      routingCache.invalidateAgent(TEST_AGENT_ID);
      routingCache.invalidateTenant(TEST_TENANT_ID);
    }
  });

  it('returns HTTP 400 when messages array is empty', async () => {
    const res = await bearer(api().post('/v1/chat/completions')).send({ messages: [] }).expect(400);

    expect(res.body.error.message).toContain('messages');
  });

  it('returns the friendly envelope for missing messages when stream=true', async () => {
    const res = await bearer(api().post('/v1/chat/completions')).send({ stream: true }).expect(200);

    // SSE payload — assert via raw text since supertest stores it on `text`.
    expect(res.text).toContain('messages');
  });
});
