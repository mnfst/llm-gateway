/**
 * SGLang provider, end to end.
 *
 * A real HTTP server stands in for the inference backend instead of a fetch
 * mock, so both halves are exercised over sockets:
 *
 *   1. discovery imports every model the server lists, prefixed with `sglang/`
 *      so a Hugging Face repo id stays unambiguous
 *   2. a proxied chat request reaches the server with that prefix stripped,
 *      leaving exactly the id the server published
 */
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';

const QWEN = 'Qwen/Qwen2.5-7B-Instruct';
const LLAMA = 'meta-llama/Llama-3-8B-Instruct';
const AGENT = 'test-agent';

interface RecordedRequest {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

let app: INestApplication;
let server: http.Server;
let apiHeaders: Record<string, string>;
let proxyHeaders: Record<string, string>;
let recorded: RecordedRequest[] = [];

function startStubServer(): Promise<number> {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const path = req.url ?? '';
      recorded.push({
        method: req.method ?? '',
        path,
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null,
      });

      if (req.method === 'GET' && path === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [QWEN, LLAMA].map((id) => ({ id, object: 'model', owned_by: 'sglang' })),
          }),
        );
        return;
      }

      if (req.method === 'POST' && path === '/v1/chat/completions') {
        const body = JSON.parse(raw) as { model?: string; stream?: boolean };
        if (body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl-sglang-stub',
              object: 'chat.completion.chunk',
              created: 0,
              model: body.model,
              choices: [{ index: 0, delta: { content: `streamed by ${body.model}` } }],
            })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl-sglang-stub',
              object: 'chat.completion.chunk',
              created: 0,
              model: body.model,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
              usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
            })}\n\n`,
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-sglang-stub',
            object: 'chat.completion',
            created: 0,
            model: body.model,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: `served by ${body.model}` },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
          }),
        );
        return;
      }

      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `unexpected path ${path}` } }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

beforeAll(async () => {
  const port = await startStubServer();
  // Read at module load by constants/sglang.ts, so it has to be set before the
  // module graph is required.
  process.env['SGLANG_HOST'] = `http://127.0.0.1:${port}`;
  process.env['MANIFEST_MODE'] = 'local';

  /* eslint-disable @typescript-eslint/no-var-requires */
  const helpers = require('./helpers') as typeof import('./helpers');
  /* eslint-enable @typescript-eslint/no-var-requires */

  app = await helpers.createTestApp();
  // createTestApp seeds the app's API key into the environment.
  apiHeaders = { 'x-api-key': process.env['API_KEY'] ?? '' };
  proxyHeaders = { Authorization: `Bearer ${helpers.TEST_OTLP_KEY}` };

  const ds = app.get(DataSource);
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
  const cachedModels = [QWEN, LLAMA].map((id) => ({
    id: `sglang/${id}`,
    displayName: id,
    provider: 'sglang',
    contextWindow: 128000,
    inputPricePerToken: 0,
    outputPricePerToken: 0,
    qualityScore: 2,
  }));

  await ds.query(
    `INSERT INTO tenant_providers
       (id, tenant_id, created_by_user_id, agent_id, provider, auth_type, is_active, connected_at, updated_at, key_prefix, cached_models)
     VALUES ($1,$2,$3,$4,$5,$6,true,$7,$7,$8,$9)`,
    [
      'tp-sglang',
      helpers.TEST_TENANT_ID,
      helpers.TEST_USER_ID,
      helpers.TEST_AGENT_ID,
      'sglang',
      'local',
      now,
      '',
      JSON.stringify(cachedModels),
    ],
  );

  await ds.query(
    `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1,$2)`,
    [helpers.TEST_AGENT_ID, 'tp-sglang'],
  );

  await ds.query(
    `INSERT INTO tier_assignments
       (id, agent_id, tier, override_route, auto_assigned_route, fallback_routes, updated_at)
     VALUES ($1,$2,$3,$4::jsonb,NULL,$5::jsonb,$6)
     ON CONFLICT (agent_id, tier) DO UPDATE SET
       override_route = EXCLUDED.override_route,
       fallback_routes = EXCLUDED.fallback_routes`,
    [
      'tier-sglang-default',
      helpers.TEST_AGENT_ID,
      'default',
      JSON.stringify({ provider: 'sglang', authType: 'local', model: `sglang/${QWEN}` }),
      JSON.stringify([]),
      now,
    ],
  );

  await ds.query(`UPDATE agents SET complexity_routing_enabled = false WHERE id = $1`, [
    helpers.TEST_AGENT_ID,
  ]);
}, 60000);

afterAll(async () => {
  await app?.close();
  await new Promise((resolve) => server.close(resolve));
});

describe('SGLang discovery', () => {
  it('imports every model the server lists, prefixed with sglang/', async () => {
    // The e2e app stubs the fetcher (helpers overrideProvider), so discovery is
    // exercised against the real class and the real socket here.
    /* eslint-disable @typescript-eslint/no-var-requires */
    const {
      ProviderModelFetcherService,
    } = require('../src/model-discovery/provider-model-fetcher.service');
    /* eslint-enable @typescript-eslint/no-var-requires */
    const fetcher: {
      fetch: (
        id: string,
        key: string,
        auth?: string,
      ) => Promise<{ id: string; provider: string }[]>;
    } = new ProviderModelFetcherService();

    const models = await fetcher.fetch('sglang', '', 'local');

    expect(models.map((m) => m.id)).toEqual([`sglang/${QWEN}`, `sglang/${LLAMA}`]);
    expect(models[0].provider).toBe('sglang');
    expect(recorded.some((r) => r.method === 'GET' && r.path === '/v1/models')).toBe(true);
  });
});

describe('SGLang proxy', () => {
  it.each([
    [QWEN, `sglang/${QWEN}`],
    [LLAMA, `sglang/${LLAMA}`],
  ])('forwards %s with the routing prefix stripped', async (wireModel, gatewayModel) => {
    recorded = recorded.filter((r) => r.method !== 'POST');

    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions')
      .set(proxyHeaders)
      .send({ model: gatewayModel, messages: [{ role: 'user', content: 'hello' }] })
      .expect(200);

    expect(res.body.choices[0].message.content).toBe(`served by ${wireModel}`);

    const forwarded = recorded.find(
      (r) => r.method === 'POST' && r.path === '/v1/chat/completions',
    );
    expect(forwarded).toBeDefined();
    expect(forwarded!.body?.model).toBe(wireModel);
  });

  it('streams and asks the server for token usage', async () => {
    recorded = recorded.filter((r) => r.method !== 'POST');

    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions')
      .set(proxyHeaders)
      .send({ model: `sglang/${QWEN}`, stream: true, messages: [{ role: 'user', content: 'hi' }] })
      .expect(200);

    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(res.text).toContain(`streamed by ${QWEN}`);
    expect(res.text).toContain('data: [DONE]');
    const forwarded = recorded.find(
      (r) => r.method === 'POST' && r.path === '/v1/chat/completions',
    );
    expect(forwarded).toBeDefined();
    expect(forwarded!.body).toEqual(
      expect.objectContaining({
        model: QWEN,
        stream: true,
        stream_options: { include_usage: true },
      }),
    );
  });

  it('refuses a bare Hugging Face id, because the prefix is what names the provider', async () => {
    // `meta-llama/Llama-3-8B-Instruct` reads as an OpenRouter vendor/model pair,
    // so a bare id can never be attributed to SGLang. Clients use the ids
    // published by /v1/models.
    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions')
      .set(proxyHeaders)
      .send({ model: LLAMA, messages: [{ role: 'user', content: 'again' }] })
      .expect(200);

    expect(res.body.model).toBe('manifest');
    expect(res.body.choices[0].message.content).toContain('is not available for this agent');
  });

  it('exposes the provider-qualified ids through /v1/models', async () => {
    const res = await request(app.getHttpServer()).get('/v1/models').set(proxyHeaders).expect(200);

    const ids = (res.body.data as { id: string }[]).map((m) => m.id);
    expect(ids).toContain(`sglang/${QWEN}`);
    expect(ids).toContain(`sglang/${LLAMA}`);
  });
});
