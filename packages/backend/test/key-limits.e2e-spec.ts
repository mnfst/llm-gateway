/**
 * The models a key may use, against a real database and real /v1 requests.
 * Every way a request can reach a model is tried on a limited key: none may
 * reach a model outside the limit.
 */
import { INestApplication } from '@nestjs/common';
import type { AllowedModel, KeyLimits } from 'manifest-shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { encrypt, getEncryptionSecret } from '../src/common/utils/crypto.util';
import { ModelDiscoveryService } from '../src/model-discovery/model-discovery.service';
import { HEALING_CLIENT, type HealingClient } from '../src/routing/autofix/healing-client';
import { RoutingCacheService } from '../src/routing/routing-core/routing-cache.service';
import {
  createTestApp,
  TEST_AGENT_ID,
  TEST_API_KEY,
  TEST_OTLP_KEY,
  TEST_TENANT_ID,
} from './helpers';

const route = (model: string, provider = 'openai'): AllowedModel => ({
  provider,
  authType: 'api_key',
  model,
});
const BIG = route('gpt-4o');
const MINI = route('gpt-4o-mini');
const NANO = route('gpt-4.1-nano');
const PROVIDER_HOSTS = ['api.openai.com', 'openrouter.ai', 'api.anthropic.com'];

let app: INestApplication;
let ds: DataSource;
let originalFetch: typeof fetch;
/** What reached the provider: the model and the key that paid for it. */
let sent: string[] = [];
/** The bodies as the provider received them. */
let bodies: Record<string, unknown>[] = [];
let failing: Record<string, number> = {};

const api = () => request(app.getHttpServer());
const chat = (body: object = {}, headers: Record<string, string> = {}) =>
  api()
    .post('/v1/chat/completions')
    .set({ Authorization: `Bearer ${TEST_OTLP_KEY}`, ...headers })
    .send({ model: 'auto', messages: [{ role: 'user', content: 'hello' }], ...body });
// These tests take models away from routes on purpose, to see what the proxy
// then does, so they say that the routes may be left without them.
const limit = (body: object, agents = ['test-agent']) =>
  api()
    .patch('/api/v1/agent-models')
    .set('x-api-key', TEST_API_KEY)
    .send({ agents, without_replacement: true, ...body });
const read = async (query = '?agent=test-agent'): Promise<KeyLimits> =>
  (await api().get(`/api/v1/agent-models${query}`).set('x-api-key', TEST_API_KEY).expect(200)).body;

function refreshCaches() {
  app.get(RoutingCacheService).invalidateAgent(TEST_AGENT_ID);
  app.get(ModelDiscoveryService).invalidateTenant(TEST_TENANT_ID);
}

async function connect(
  id: string,
  models: string[],
  selection: string[] | null = null,
  provider = 'openai',
) {
  await ds.query(
    `INSERT INTO tenant_providers
       (id, tenant_id, provider, auth_type, label, api_key_encrypted, is_active, cached_models, model_selection)
     VALUES ($1, $2, $6, 'api_key', $1, $3, true, $4, $5)`,
    [
      id,
      TEST_TENANT_ID,
      encrypt(`sk-${id}`, getEncryptionSecret()),
      JSON.stringify(
        models.map((model) => ({
          id: model,
          displayName: model,
          provider,
          authType: 'api_key',
          contextWindow: 128000,
          inputPricePerToken: 0.000001,
          outputPricePerToken: 0.000002,
          qualityScore: 3,
        })),
      ),
      selection && JSON.stringify({ models: selection, initial: null, known: models }),
      provider,
    ],
  );
  await ds.query(
    `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1, $2)`,
    [TEST_AGENT_ID, id],
  );
}

async function setTier(tier: string, override: AllowedModel, fallbacks: AllowedModel[] = []) {
  await ds.query(
    `INSERT INTO tier_assignments (id, agent_id, tier, override_route, fallback_routes, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, now())
     ON CONFLICT (agent_id, tier) DO UPDATE
       SET override_route = EXCLUDED.override_route, fallback_routes = EXCLUDED.fallback_routes`,
    [`kl-${tier}`, TEST_AGENT_ID, tier, JSON.stringify(override), JSON.stringify(fallbacks)],
  );
  refreshCaches();
}

const setAgent = async (column: string, value: boolean) => {
  await ds.query(`UPDATE agents SET ${column} = $1 WHERE id = $2`, [value, TEST_AGENT_ID]);
  refreshCaches();
};

/** Waits for the row the Requests log shows for a refused request. */
async function expectRefusedRequest(message: string) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const [row] = await ds.query(
      `SELECT id FROM requests
       WHERE agent_id = $1 AND error_code = 'M304' AND error_message LIKE $2`,
      [TEST_AGENT_ID, `%${message}%`],
    );
    if (row) return;
    if (Date.now() > deadline) throw new Error(`No refused request says "${message}"`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await connect('kl-one', [BIG.model, MINI.model]);
  await connect('kl-two', [BIG.model, MINI.model, NANO.model]);
  await connect('kl-or', ['meta/llama', 'openai/gpt-5'], null, 'openrouter');
  await connect('kl-claude', ['claude-opus-5', 'claude-haiku-5-5'], null, 'anthropic');
  originalFetch = global.fetch;
  global.fetch = (async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!PROVIDER_HOSTS.includes(url.hostname)) return originalFetch(input, init);
    const body = JSON.parse(String(init?.body));
    const { model, stream } = body;
    bodies.push(body);
    const key = new Headers(init?.headers).get('authorization')?.replace('Bearer sk-', '');
    sent.push(`${model} ${key}`);
    if (failing[model]) {
      return Response.json({ error: { message: 'no' } }, { status: failing[model] });
    }
    if (stream) {
      const chunks = [
        { choices: [{ delta: { content: 'ok' } }] },
        { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1 } },
      ];
      return new Response(
        chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return Response.json({
      id: 'x',
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  }) as typeof fetch;
}, 60000);

afterAll(async () => {
  global.fetch = originalFetch;
  await app.close();
});

beforeEach(async () => {
  await ds.query(`DELETE FROM requests WHERE agent_id = $1`, [TEST_AGENT_ID]);
  await ds.query(`DELETE FROM header_tiers WHERE agent_id = $1`, [TEST_AGENT_ID]);
  await ds.query(`DELETE FROM specificity_assignments WHERE agent_id = $1`, [TEST_AGENT_ID]);
  await ds.query(
    `UPDATE agents SET complexity_routing_enabled = false, autofix_enabled = false WHERE id = $1`,
    [TEST_AGENT_ID],
  );
  await setTier('default', MINI);
  await limit({ models: [MINI] }).expect(200);
  sent = [];
  bodies = [];
  failing = {};
});

describe('a limited key', () => {
  it('uses the models of its limit', async () => {
    await chat().expect(200);
    await chat({ model: 'openai/gpt-4o-mini' }).expect(200);
    expect(sent.map((call) => call.split(' ')[0])).toEqual([MINI.model, MINI.model]);
  });

  it.each(['openai/gpt-4o', 'gpt-4o'])('refuses %s by name, and records it', async (model) => {
    const res = await chat({ model });
    expect(JSON.stringify(res.body)).toContain('M304');
    expect(sent).toEqual([]);
    await expectRefusedRequest('is turned off for this key');
  });

  it('refuses a model of the provider that no connection lists', async () => {
    const res = await chat({ model: 'openai/gpt-unlisted' });
    expect(JSON.stringify(res.body)).toMatch(/M30[24]/);
    expect(sent).toEqual([]);
  });

  it('refuses its default model', async () => {
    await setTier('default', BIG);
    expect(JSON.stringify((await chat()).body)).toContain('M304');
    expect(sent).toEqual([]);
  });

  it('skips a fallback outside the limit and tries the next one', async () => {
    failing = { [MINI.model]: 503 };
    await limit({ models: [MINI, NANO] }).expect(200);
    await setTier('default', MINI, [BIG, NANO]);
    await chat().expect(200);
    const models = sent.map((call) => call.split(' ')[0]);
    expect(models).not.toContain(BIG.model);
    expect(models.at(-1)).toBe(NANO.model);
  });

  it('refuses the model of a custom tier', async () => {
    await ds.query(
      `INSERT INTO header_tiers
         (id, tenant_id, agent_id, name, header_key, header_value, badge_color, override_route)
       VALUES ('kl-ht', $1, $2, 'Deep', 'x-manifest-tier', 'deep', 'indigo', $3::jsonb)`,
      [TEST_TENANT_ID, TEST_AGENT_ID, JSON.stringify(BIG)],
    );
    refreshCaches();
    await chat({}, { 'x-manifest-tier': 'deep' });
    expect(sent.map((call) => call.split(' ')[0])).not.toContain(BIG.model);
  });

  it('refuses the model of a task type', async () => {
    await ds.query(
      `INSERT INTO specificity_assignments (id, agent_id, category, is_active, override_route)
       VALUES ('kl-sp', $1, 'coding', true, $2::jsonb)`,
      [TEST_AGENT_ID, JSON.stringify(BIG)],
    );
    refreshCaches();
    await chat(
      { messages: [{ role: 'user', content: 'write a python function' }] },
      { 'x-manifest-specificity': 'coding' },
    );
    expect(sent.map((call) => call.split(' ')[0])).not.toContain(BIG.model);
  });

  it('refuses the model of a complexity tier', async () => {
    await setAgent('complexity_routing_enabled', true);
    for (const tier of ['simple', 'standard', 'complex', 'reasoning']) await setTier(tier, BIG);
    expect(JSON.stringify((await chat()).body)).toContain('M304');
    expect(sent).toEqual([]);
  });

  it.each([
    ['the default model', () => setTier('default', MINI)],
    ['a fallback', () => setTier('default', NANO, [MINI])],
  ])('does not let Autofix rename %s to a refused model', async (_name, route) => {
    const heal = jest
      .spyOn(app.get<HealingClient>(HEALING_CLIENT), 'heal')
      .mockImplementation(async ({ request: body }) => ({
        status: 'patched',
        issueId: 'i',
        patchId: 'p',
        healAttemptId: 'h',
        operations: [],
        healedBody: { ...body, model: BIG.model },
      }));
    await limit({ models: [MINI, NANO] }).expect(200);
    await setAgent('autofix_enabled', true);
    await route();
    failing = { [MINI.model]: 400, [NANO.model]: 503 };
    await chat();
    expect(heal).toHaveBeenCalled();
    expect(sent.map((call) => call.split(' ')[0])).not.toContain(BIG.model);
    heal.mockRestore();
  });

  it('does not send OpenRouter a backup model outside the limit', async () => {
    await limit({ models: [route('meta/llama', 'openrouter')] }).expect(200);
    const backups = ['openai/gpt-5', 'meta/llama'];
    await chat({ model: 'openrouter/meta/llama', models: backups }).expect(200);
    expect(bodies).toEqual([expect.objectContaining({ models: ['meta/llama'] })]);
    await limit({ models: null }).expect(200);
    await chat({ model: 'openrouter/meta/llama', models: backups }).expect(200);
    expect(bodies[1]).toMatchObject({ models: backups });
  });

  it('does not let Anthropic fall back to, or a tool run on, a model outside the limit', async () => {
    await limit({ models: [route('claude-haiku-5-5', 'anthropic')] }).expect(200);
    const message = (body: object) =>
      api()
        .post('/v1/messages')
        .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
        .send({
          model: 'anthropic/claude-haiku-5-5',
          max_tokens: 10,
          messages: [{ role: 'user', content: 'hi' }],
          ...body,
        });
    await message({ fallbacks: [{ model: 'claude-opus-5' }] });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty('fallbacks');
    const tools = [{ type: 'advisor_20260301', name: 'advisor', model: 'claude-opus-5' }];
    const refused = await message({ tools });
    expect(JSON.stringify(refused.body)).toContain('M304');
    expect(bodies).toHaveLength(1);
  });

  it('skips a fallback whose tool would run on a model outside the limit', async () => {
    const llama = route('meta/llama', 'openrouter');
    await limit({ models: [MINI, llama] }).expect(200);
    await setTier('default', MINI, [llama]);
    failing = { [MINI.model]: 503 };
    // Allowed through OpenAI, not through OpenRouter.
    await chat({ tools: [{ type: 'advisor', model: MINI.model }] });
    expect(sent.map((call) => call.split(' ')[0])).toEqual([MINI.model]);
  });

  it('refuses a tool that runs on a model outside the limit on the Responses API', async () => {
    const res = await api()
      .post('/v1/responses')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .send({
        model: 'openai/gpt-4o-mini',
        input: 'hi',
        tools: [{ type: 'image_generation', model: 'gpt-image' }],
      });
    expect(JSON.stringify(res.body)).toContain('M304');
    expect(sent).toEqual([]);
  });

  it('lists only its models', async () => {
    const list = () => api().get('/v1/models').set('Authorization', `Bearer ${TEST_OTLP_KEY}`);
    const ids = async () =>
      (await list().expect(200)).body.data.map((model: { id: string }) => model.id).join(' ');
    expect(await ids()).toContain(MINI.model);
    expect(await ids()).not.toMatch(/gpt-4o(\s|$)/);
    await limit({ models: null }).expect(200);
    expect(await ids()).toMatch(/gpt-4o(\s|$)/);
  });

  it('does not get the models the account turns on', async () => {
    await api()
      .patch('/api/v1/models/selection')
      .set('x-api-key', TEST_API_KEY)
      .send({ changes: [{ connection_id: 'kl-one', activate: [BIG.model] }] })
      .expect(200);
    expect((await read()).keys[0].allowed).toEqual([MINI]);
    expect(JSON.stringify((await chat({ model: 'openai/gpt-4o' })).body)).toContain('M304');
  });
});

describe('a model turned off in the account', () => {
  const select = (connection_id: string, models: string[] | null) =>
    api()
      .patch('/api/v1/models/selection')
      .set('x-api-key', TEST_API_KEY)
      .send({ changes: [{ connection_id, models }], without_replacement: true })
      .expect(200);

  beforeEach(() => limit({ models: null }).expect(200));
  afterEach(async () => {
    await select('kl-one', null);
    await select('kl-two', null);
  });

  it('is served by the other connection of the provider, then by none', async () => {
    await select('kl-one', [MINI.model]);
    await chat({ model: 'openai/gpt-4o' }).expect(200);
    expect(sent).toEqual(['gpt-4o kl-two']);

    await select('kl-two', [MINI.model]);
    const res = await chat({ model: 'openai/gpt-4o' });
    expect(JSON.stringify(res.body)).toContain('M304');
    await expectRefusedRequest('is turned off in this account');
    expect(sent).toHaveLength(1);
  });

  it('cannot run in the Playground, which has no key limit of its own', async () => {
    await select('kl-one', [MINI.model]);
    await select('kl-two', [MINI.model]);
    const { provider, authType, model } = BIG;
    // The Playground agent is made on the first run, with every connection.
    const res = await api()
      .post('/api/v1/playground/run')
      .set('x-api-key', TEST_API_KEY)
      .send({ provider, authType, model, messages: [{ role: 'user', content: 'hi' }] })
      .expect(403);
    expect(res.body.message).toContain('M304');
    expect(sent).toEqual([]);
  });

  it('stays in the limit of a key, and comes back with the account', async () => {
    await limit({ models: [BIG, MINI] }).expect(200);
    await select('kl-one', [MINI.model]);
    await select('kl-two', [MINI.model]);
    const { keys, models } = await read();
    expect(keys[0].allowed).toEqual([BIG, MINI]);
    expect(models.find((model) => model.model === BIG.model)).toMatchObject({ active: false });
    await select('kl-one', null);
    await chat({ model: 'openai/gpt-4o' }).expect(200);
    expect(sent).toEqual(['gpt-4o kl-one']);
  });
});

describe('GET and PATCH /api/v1/agent-models', () => {
  it('reads one key with the models its routing uses, and refuses an unknown one', async () => {
    const { keys, models } = await read();
    expect(keys).toEqual([
      { name: 'test-agent', display_name: expect.any(String), allowed: [MINI], routed: [MINI] },
    ]);
    expect(models.map((model) => model.model)).toEqual(
      expect.arrayContaining([NANO.model, BIG.model, MINI.model]),
    );
    expect((await read('')).keys).toHaveLength(1);
    await api().get('/api/v1/agent-models?agent=nope').set('x-api-key', TEST_API_KEY).expect(404);
  });

  it('adds and removes models, and changes no key when one is wrong', async () => {
    await limit({ add: [NANO], remove: [MINI] }).expect(200);
    expect((await read()).keys[0].allowed).toEqual([NANO]);
    await limit({ models: null }, ['test-agent', 'nope']).expect(404);
    await limit({ add: [route('nope')] }).expect(400);
    await limit({}).expect(400);
    expect((await read()).keys[0].allowed).toEqual([NANO]);
  });

  it('leaves a key without a limit alone when a model is added', async () => {
    await limit({ models: null }).expect(200);
    await limit({ add: [NANO] }).expect(200);
    expect((await read()).keys[0].allowed).toBeNull();
    await limit({ remove: [NANO] }).expect(200);
    expect((await read()).keys[0].allowed).toEqual(expect.arrayContaining([BIG, MINI]));
  });

  it('shows the size of the limit in the list of keys', async () => {
    const res = await api().get('/api/v1/agents').set('x-api-key', TEST_API_KEY).expect(200);
    expect(res.body.agents[0].model_limit).toBe(1);
  });

  it('copies the limit to a duplicate', async () => {
    await api()
      .post('/api/v1/agents/test-agent/duplicate')
      .set('x-api-key', TEST_API_KEY)
      .send({ name: 'limited-copy' })
      .expect(201);
    expect((await read('?agent=limited-copy')).keys[0].allowed).toEqual([MINI]);
  });
});
