/**
 * Replacing a model against a real database: where the keys use it, the
 * suggestion, all or nothing, the exact undo, and the requests that ask for the
 * replaced model by name.
 */
import { INestApplication } from '@nestjs/common';
import type { ModelReplacement, ModelRoute, ModelUses, ReplaceResult } from 'manifest-shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { encrypt, getEncryptionSecret } from '../src/common/utils/crypto.util';
import {
  createTestApp,
  TEST_AGENT_ID,
  TEST_API_KEY,
  TEST_OTLP_KEY,
  TEST_TENANT_ID,
} from './helpers';

const KEY = 'test-agent';
const route = (model: string, part: Partial<ModelRoute> = {}): ModelRoute => ({
  provider: 'openai',
  authType: 'api_key',
  model,
  ...part,
});
const [BIG, MINI, NANO] = ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1-nano'].map((model) => route(model));

let app: INestApplication;
let ds: DataSource;
let originalFetch: typeof global.fetch;
let sent: string[] = [];

const api = () => request(app.getHttpServer());
const post = (path: string, body: object) =>
  api().post(`/api/v1/models/${path}`).set('x-api-key', TEST_API_KEY).send(body);
const usages = async (query = 'model=openai/gpt-4o'): Promise<ModelUses> =>
  (await api().get(`/api/v1/models/usages?${query}`).set('x-api-key', TEST_API_KEY).expect(200))
    .body;
const chat = (model: string) =>
  api()
    .post('/v1/chat/completions')
    .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
    .send({ model, messages: [{ role: 'user', content: 'hi' }] });
const tier = async (id: string) =>
  (
    await ds.query(
      `SELECT override_route, auto_assigned_route, fallback_routes FROM tier_assignments WHERE id = $1`,
      [id],
    )
  )[0];
const headerRow = async () =>
  (await ds.query(`SELECT override_route, fallback_routes FROM header_tiers WHERE id = 'mr-h'`))[0];

async function setRules() {
  await ds.query('DELETE FROM tier_assignments');
  await ds.query('DELETE FROM header_tiers');
  await ds.query('DELETE FROM model_redirects');
  await ds.query('DELETE FROM agent_messages');
  await ds.query('DELETE FROM agent_model_params');
  await ds.query(
    `INSERT INTO tier_assignments (id, agent_id, tier, override_route, fallback_routes)
     VALUES ('mr-t', $1, 'default', $2, $3), ('mr-b', 'mr-agent-b', 'default', $2, NULL)`,
    [TEST_AGENT_ID, JSON.stringify(BIG), JSON.stringify([MINI, NANO])],
  );
  await ds.query(
    `INSERT INTO header_tiers (id, tenant_id, agent_id, name, header_key, header_value, badge_color, override_route, fallback_routes)
     VALUES ('mr-h', $1, $2, 'Premium', 'x-tier', 'premium', 'indigo', $3, $4)`,
    [TEST_TENANT_ID, TEST_AGENT_ID, JSON.stringify(NANO), JSON.stringify([BIG])],
  );
  await ds.query(
    `INSERT INTO agent_model_params (id, agent_id, scope_key, provider, auth_type, model_name, params)
     VALUES ('mr-p', $1, 'tier:default', 'openai', 'api_key', 'gpt-4o', '{"temperature": 1}')`,
    [TEST_AGENT_ID],
  );
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await ds.query(
    `INSERT INTO agents (id, name, tenant_id, is_active) VALUES ('mr-agent-b', 'zeta', $1, true)`,
    [TEST_TENANT_ID],
  );
  await ds.query(
    `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, api_key_encrypted, is_active, cached_models)
     VALUES ('mr-c', $1, 'openai', 'api_key', 'Work', $2, true, $3)`,
    [
      TEST_TENANT_ID,
      encrypt('sk-test', getEncryptionSecret()),
      JSON.stringify(
        [BIG, MINI, NANO].map(({ model }) => ({
          id: model,
          displayName: model,
          provider: 'openai',
          authType: 'api_key',
          contextWindow: 128000,
        })),
      ),
    ],
  );
  await ds.query(
    `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1, 'mr-c'), ('mr-agent-b', 'mr-c')`,
    [TEST_AGENT_ID],
  );
  originalFetch = global.fetch;
  global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== 'api.openai.com') return originalFetch(input, init);
    const { model } = JSON.parse(String(init?.body));
    sent.push(model);
    return Response.json({
      id: 'x',
      object: 'chat.completion',
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
    });
  }) as typeof global.fetch;
});

afterAll(async () => {
  global.fetch = originalFetch;
  await app.close();
});

beforeEach(async () => {
  sent = [];
  await setRules();
});

/** Every use of gpt-4o replaced by the same model. */
const all = (uses: ModelUses['uses'], to: ModelRoute | null): ModelReplacement[] =>
  uses.map(({ key, where, where_name, role, position, route: from }) => ({
    key,
    where,
    where_name,
    role,
    position,
    route: from,
    to,
  }));

describe('replacing a model', () => {
  it('lists where each key uses it, with what each key can use instead', async () => {
    const { uses, keys, choices } = await usages();
    expect(
      uses.map((use) => [use.key, use.where, use.where_name, use.role, use.has_params]),
    ).toEqual([
      [KEY, 'tier', 'default', 'primary', true],
      [KEY, 'header', 'Premium', 'fallback', false],
      ['zeta', 'tier', 'default', 'primary', false],
    ]);
    expect(keys.find((key) => key.name === KEY)).toMatchObject({
      allowed: null,
      connections: ['mr-c'],
    });
    expect(choices.map((choice) => choice.model).sort()).toEqual([
      NANO.model,
      BIG.model,
      MINI.model,
    ]);
    expect((await usages('agent=zeta')).uses).toHaveLength(1);
  });

  it('replaces it everywhere at once, leaves no double, and puts it back exactly', async () => {
    const before = [await tier('mr-t'), await tier('mr-b'), await headerRow()];
    const { uses } = await usages();
    const res: ReplaceResult = (
      await post('replace', { replacements: all(uses, MINI) }).expect(200)
    ).body;
    expect(res.applied).toBe(true);
    expect(res.changes.map((change) => [change.duplicate, change.params_reset])).toEqual([
      [true, true],
      [false, false],
      [false, false],
    ]);
    expect(await tier('mr-t')).toEqual({
      override_route: MINI,
      auto_assigned_route: null,
      fallback_routes: [NANO],
    });
    expect((await tier('mr-b')).override_route).toEqual(MINI);
    expect((await headerRow()).fallback_routes).toEqual([MINI]);
    expect((await usages()).uses).toEqual([]);

    await post('replace/undo', res.undo!).expect(200);
    expect([await tier('mr-t'), await tier('mr-b'), await headerRow()]).toEqual(before);
    await post('replace/undo', res.undo!).expect(409);
  });

  it('changes nothing when one line cannot be replaced', async () => {
    const before = await tier('mr-t');
    const replacements = all((await usages()).uses, MINI);
    replacements[2].route = NANO;
    await post('replace', { replacements }).expect(409);
    expect(await tier('mr-t')).toEqual(before);

    const unknown = all((await usages()).uses, route('nope'));
    await post('replace', { replacements: unknown }).expect(400);
    await post('replace', { replacements: [{ ...replacements[0], key: 'nobody' }] }).expect(404);
    await post('replace', { replacements: [] }).expect(400);
    await post('replace', {}).expect(400);
    expect(await tier('mr-t')).toEqual(before);
  });

  it('replaces it for every key but one, after showing what would change', async () => {
    const wish = { model: 'openai/gpt-4o', with: 'openai/gpt-4o-mini', except: ['zeta'] };
    const dry: ReplaceResult = (await post('replace', { ...wish, dry_run: true }).expect(200)).body;
    expect(dry).toMatchObject({ applied: false, undo: null, unresolved: [] });
    expect(dry.changes).toHaveLength(2);
    expect((await tier('mr-t')).override_route).toEqual(BIG);

    await post('replace', wish).expect(200);
    expect((await tier('mr-t')).override_route).toEqual(MINI);
    expect((await tier('mr-b')).override_route).toEqual(BIG);
  });

  it('never gives a key a model it may not use', async () => {
    const limit = (models: ModelRoute[] | null) =>
      api()
        .patch('/api/v1/agent-models')
        .set('x-api-key', TEST_API_KEY)
        .send({ agents: ['zeta'], models })
        .expect(200);
    await limit([BIG, NANO]);
    await post('replace', { model: 'openai/gpt-4o', with: 'gpt-4o-mini' }).expect(400);
    expect((await tier('mr-t')).override_route).toEqual(BIG);
    await limit(null);
  });

  it('drops a model with no replacement: the first fallback takes over', async () => {
    await post('replace', { model: 'openai/gpt-4o', with: null }).expect(200);
    expect(await tier('mr-t')).toEqual({
      override_route: MINI,
      auto_assigned_route: null,
      fallback_routes: [NANO],
    });
    expect((await tier('mr-b')).override_route).toBeNull();
    expect((await headerRow()).fallback_routes).toBeNull();
  });

  it('sends the requests that ask for it by name to the new one, until undone', async () => {
    await chat('openai/gpt-4o').expect(200);
    const deadline = Date.now() + 5000;
    const named = async () =>
      (await usages(`agent=${KEY}&model=openai/gpt-4o`)).uses.filter(
        (use) => use.where === 'named',
      );
    while ((await named()).length === 0 && Date.now() < deadline) await tick();
    const [use] = await named();
    expect(use).toMatchObject({ where_name: 'gpt-4o', requests: 1, live: true });

    const res: ReplaceResult = (
      await post('replace', { replacements: all([use], MINI) }).expect(200)
    ).body;
    await chat('openai/gpt-4o').expect(200);
    await chat('gpt-4o').expect(200);
    expect(sent).toEqual([BIG.model, MINI.model, MINI.model]);
    expect(await named()).toEqual([]);

    const redirected = async () =>
      ds.query(
        `SELECT r.requested_model, at.model FROM requests r JOIN agent_messages at ON at.request_id = r.id
         WHERE at.routing_reason = 'redirect' AND at.status = 'success' ORDER BY r.timestamp`,
      );
    while ((await redirected()).length < 2 && Date.now() < deadline) await tick();
    expect(await redirected()).toEqual([
      { requested_model: 'openai/gpt-4o', model: 'gpt-4o-mini' },
      { requested_model: 'gpt-4o', model: 'gpt-4o-mini' },
    ]);

    // The redirect is itself a use of the new model, and can be replaced in turn.
    const next = (await usages('model=openai/gpt-4o-mini')).uses.filter(
      (candidate) => candidate.where === 'redirect',
    );
    expect(next.map((candidate) => candidate.where_name)).toEqual(['openai/gpt-4o']);
    await post('replace', { replacements: all(next, NANO) }).expect(200);
    await chat('openai/gpt-4o').expect(200);
    expect(sent.at(-1)).toBe(NANO.model);
    await post('replace/undo', res.undo!).expect(409);

    const last = (await usages(`agent=${KEY}`)).uses.filter(
      (candidate) => candidate.where === 'redirect',
    );
    await post('replace', { replacements: all(last, null) }).expect(200);
    await chat('openai/gpt-4o').expect(200);
    expect(sent.at(-1)).toBe(BIG.model);
  });
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('turning off a model the keys rely on', () => {
  const models = (body: object) =>
    api()
      .put('/api/v1/providers/connections/mr-c/models')
      .set('x-api-key', TEST_API_KEY)
      .send(body);
  const limit = (body: object) =>
    api().patch('/api/v1/agent-models').set('x-api-key', TEST_API_KEY).send(body);
  const selection = async () =>
    (await ds.query(`SELECT model_selection FROM tenant_providers WHERE id = 'mr-c'`))[0]
      .model_selection;
  afterEach(async () => {
    await ds.query(`UPDATE tenant_providers SET model_selection = NULL WHERE id = 'mr-c'`);
    await ds.query(`UPDATE agents SET allowed_models = NULL WHERE id IN ($1, 'mr-agent-b')`, [
      TEST_AGENT_ID,
    ]);
  });

  it('is refused with the uses it would break, and changes nothing', async () => {
    const res = await models({ models: ['gpt-4o-mini', 'gpt-4.1-nano'] }).expect(409);
    expect(res.body.message).toContain('without a model');
    expect(
      res.body.uses.map(({ key, where, role }: ModelReplacement) => `${key} ${where} ${role}`),
    ).toEqual(
      // Another connection of the test key still serves its default route.
      ['test-agent header fallback', 'zeta tier primary'],
    );
    expect(await selection()).toBeNull();
    expect((await tier('mr-t')).override_route).toEqual(BIG);
  });

  it('replaces them in the same save, and the undo puts the routes back', async () => {
    const res = await models({
      models: ['gpt-4o-mini', 'gpt-4.1-nano'],
      replace_with: 'openai/gpt-4o-mini',
    }).expect(200);
    expect((await selection()).models).toEqual(['gpt-4o-mini', 'gpt-4.1-nano']);
    expect((await tier('mr-b')).override_route).toEqual(MINI);
    expect((await headerRow()).fallback_routes).toEqual([MINI]);
    await models({ models: null }).expect(200);
    await post('replace/undo', res.body.undo).expect(200);
    expect((await tier('mr-b')).override_route).toEqual(BIG);
    expect((await headerRow()).fallback_routes).toEqual([BIG]);
  });

  it('leaves them without a model only when asked', async () => {
    await limit({ agents: ['zeta'], models: [NANO] }).expect(409);
    expect(
      (await ds.query(`SELECT allowed_models FROM agents WHERE id = 'mr-agent-b'`))[0]
        .allowed_models,
    ).toBeNull();
    const res = await limit({ agents: ['zeta'], models: [NANO], without_replacement: true }).expect(
      200,
    );
    expect(res.body).toMatchObject({ updated: 1, changes: [], undo: null });
    expect((await tier('mr-b')).override_route).toEqual(BIG);
  });
});
