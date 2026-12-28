/**
 * The store against a real database: GET /api/v1/models, /models/:maker/:slug,
 * its keys, and /models/usage. One line per model whoever serves it, and nothing of
 * another tenant's connections or usage.
 */
import { INestApplication } from '@nestjs/common';
import type { ModelItem } from 'manifest-shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { createTestApp, TEST_AGENT_ID, TEST_API_KEY, TEST_TENANT_ID } from './helpers';

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const get = (path: string, user?: string) => {
  const call = api().get(`/api/v1/models${path}`).set('x-api-key', TEST_API_KEY);
  return user ? call.set('x-test-user-id', user) : call;
};

async function insertAttempt(id: string, tenant: string, over: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = {
    id,
    tenant_id: tenant,
    timestamp: toLocalSqlTimestamp(new Date()),
    status: 'success',
    provider: 'openai',
    auth_type: 'api_key',
    model: 'gpt-4o',
    tenant_provider_id: null,
    input_tokens: 10,
    output_tokens: 5,
    cost_usd: 0.5,
    ...over,
  };
  const columns = Object.keys(row);
  await ds.query(
    `INSERT INTO "agent_messages" (${columns.map((c) => `"${c}"`).join(', ')})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row),
  );
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await ds.query(`INSERT INTO "tenants" ("id", "name", "is_active") VALUES ('store-b', 'b', true)`);
  const connect = (id: string, tenant: string, selection: object | null) =>
    ds.query(
      `INSERT INTO "tenant_providers"
         ("id", "tenant_id", "provider", "auth_type", "label", "is_active", "cached_models", "model_selection")
       VALUES ($1, $2, 'openai', 'api_key', $1, true, $3, $4)`,
      [
        id,
        tenant,
        JSON.stringify([
          { id: 'gpt-4o', displayName: 'GPT-4o', provider: 'openai' },
          { id: 'gpt-4o-mini', displayName: 'GPT-4o mini', provider: 'openai' },
        ]),
        selection && JSON.stringify(selection),
      ],
    );
  await connect('store-conn', TEST_TENANT_ID, {
    models: ['gpt-4o'],
    initial: null,
    known: ['gpt-4o', 'gpt-4o-mini'],
  });
  await connect('store-other', 'store-b', null);
  await insertAttempt('u1', TEST_TENANT_ID, {
    tenant_provider_id: 'store-conn',
    agent_name: 'hermes',
  });
  await insertAttempt('u2', TEST_TENANT_ID, {
    tenant_provider_id: 'store-conn',
    status: 'error',
    error_http_status: 401,
  });
  await insertAttempt('u3', TEST_TENANT_ID, { auth_type: 'subscription' });
  await insertAttempt('u4', TEST_TENANT_ID, { model: null });
  await insertAttempt('u5', 'store-b', { tenant_provider_id: 'store-other' });
  await insertAttempt('u6', TEST_TENANT_ID, { auth_type: null, model: 'gpt-4o-mini' });
});

afterAll(async () => {
  await app.close();
});

describe('store', () => {
  it('requires a credential', async () => {
    await api().get('/api/v1/models').expect(401);
    await api().get('/api/v1/models/usage').expect(401);
  });

  it('lists a model once, with every offer and only the caller’s connections', async () => {
    const models: ModelItem[] = (await get('').expect(200)).body.models;
    const gpt = models.filter((model) => model.id === 'openai/gpt-4o');
    expect(gpt).toHaveLength(1);
    expect(gpt[0].active).toBe(true);
    expect(gpt[0].offers.find((offer) => offer.provider === 'openai')!.request_model).toBe(
      'openai/gpt-4o',
    );
    expect(gpt[0].offers.map((offer) => offer.provider).sort()).toEqual(
      expect.arrayContaining(['openai', 'openrouter']),
    );
    const connections = models.flatMap((m) => m.offers.flatMap((o) => o.connections));
    expect(new Set(connections.map((c) => c.id))).toEqual(new Set(['store-conn']));
  });

  it('filters on the query, and refuses a wrong one', async () => {
    const ids = async (query: string) =>
      (await get(query).expect(200)).body.models.map((model: ModelItem) => model.id);
    expect(await ids('?active=true')).toEqual(['openai/gpt-4o']);
    expect(await ids('?connection=store-conn&active=false')).toEqual(['openai/gpt-4o-mini']);
    expect(await ids('?provider=openrouter&maker=zai&maker=nobody')).toEqual(['zai/glm-5']);
    await get('?auth_type=free').expect(400);
    await get('?active=maybe').expect(400);
    await get('?max_input_price=-1').expect(400);
  });

  it('gives the catalogue to anyone, with nothing of an account in it', async () => {
    const res = await api().get('/api/v1/public/store/models').expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    const ids = res.body.models.map((model: { id: string }) => model.id);
    expect(ids).toEqual(expect.arrayContaining(['openai/gpt-4o', 'openai/gpt-4o-mini']));
    expect(JSON.stringify(res.body)).not.toMatch(/store-conn|store-other|request_model|"active"/);

    const one = await api().get('/api/v1/public/store/models/openai/gpt-4o').expect(200);
    // The public sources (here OpenRouter), never the caller's own connection list.
    expect(one.body.offers.map((offer: { provider: string }) => offer.provider)).toEqual(
      expect.arrayContaining(['openrouter']),
    );
    await api().get('/api/v1/public/store/models/openai/nope').expect(404);

    const filtered = await api().get('/api/v1/public/store/models?maker=zai&provider=openrouter');
    expect(filtered.body.models.map((model: { id: string }) => model.id)).toEqual(['zai/glm-5']);
    // The account filters do not exist here.
    await api().get('/api/v1/public/store/models?active=true').expect(400);
    await api().get('/api/v1/public/store/models?connection=store-conn').expect(400);
  });

  it('reads one model, or says there is none', async () => {
    expect((await get('/openai/gpt-4o').expect(200)).body.name).toBe('GPT-4o');
    await get('/openai/nope').expect(404);
  });

  it('says which keys use a model, and which can', async () => {
    await ds.query(
      `INSERT INTO "agent_enabled_providers" ("agent_id", "tenant_provider_id") VALUES ($1, 'store-conn')`,
      [TEST_AGENT_ID],
    );
    await ds.query(
      `INSERT INTO "tier_assignments" ("id", "agent_id", "tier", "fallback_routes")
       VALUES ('store-tier', $1, 'default', $2)`,
      [
        TEST_AGENT_ID,
        JSON.stringify([{ provider: 'openai', authType: 'api_key', model: 'gpt-4o' }]),
      ],
    );
    await insertAttempt('n1', TEST_TENANT_ID, {
      agent_id: TEST_AGENT_ID,
      routing_tier: 'direct',
      timestamp: toLocalSqlTimestamp(new Date()),
      cost_usd: 0,
      input_tokens: 0,
      output_tokens: 0,
      model: 'gpt-4o-mini',
      request_id: null,
    });
    const { keys } = (await get('/openai/gpt-4o/keys').expect(200)).body;
    expect(keys).toEqual([
      expect.objectContaining({
        name: 'test-agent',
        can_use: true,
        named: null,
        routes: [expect.objectContaining({ role: 'fallback', position: 1 })],
      }),
    ]);
    const mini = (await get('/openai/gpt-4o-mini/keys').expect(200)).body.keys;
    expect(mini[0]).toMatchObject({ can_use: false, routes: [], named: { requests: 1 } });
    await get('/openai/nope/keys').expect(404);
    expect((await get('/openai/gpt-4o/keys', 'store-no-tenant').expect(200)).body.keys).toEqual([]);
  });

  it('counts dollars for a key and only tokens for a subscription', async () => {
    const { models, connections } = (await get('/usage').expect(200)).body;
    expect(connections).toEqual([
      expect.objectContaining({
        connection_id: 'store-conn',
        attempts: 2,
        succeeded: 1,
        cost_usd: 1,
        last_refused_at: expect.any(String),
      }),
    ]);
    const usage = models.find((model: { id: string }) => model.id === 'openai/gpt-4o').usage;
    expect(usage).toHaveLength(2);
    expect(usage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          connection_id: 'store-conn',
          attempts: 2,
          succeeded: 1,
          tokens: 30,
          cost_usd: 1,
        }),
        expect.objectContaining({ auth_type: 'subscription', tokens: 15, cost_usd: null }),
      ]),
    );
    const mini = models.find((model: { id: string }) => model.id === 'openai/gpt-4o-mini');
    expect(mini.usage[0].auth_type).toBe('api_key');
  });

  it('reads the usage of one model, for the caller only, and for one connection or key', async () => {
    const all = (await get('/openai/gpt-4o/overview').expect(200)).body;
    expect(all.range).toBe('30d');
    // u1, u2 and u3 of this tenant: never u5 of another one, u6 of another model.
    expect(all.totals).toMatchObject({ attempts: 3, succeeded: 2, tokens: 45, cost_usd: 1 });
    expect(all.connections.map((c: { connection_id: string | null }) => c.connection_id)).toEqual(
      expect.arrayContaining(['store-conn', null]),
    );
    expect(all.series.attempts).toHaveLength(1);
    expect(all.series.attempts[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const one = (await get('/openai/gpt-4o/overview?connection=store-conn&range=24h').expect(200))
      .body;
    expect(one.totals.attempts).toBe(2);
    expect(one.series.attempts[0].hour).toMatch(/Z$/);
    const byKey = (await get('/openai/gpt-4o/overview?agent=hermes')).body;
    expect(byKey.keys).toEqual([expect.objectContaining({ name: 'hermes', attempts: 1 })]);
    expect(
      (await get('/openai/gpt-4o/overview?agent=nobody').expect(200)).body.totals.attempts,
    ).toBe(0);

    // u3 is the only one a subscription served.
    const plan = (await get('/openai/gpt-4o/overview?provider=openai&auth_type=subscription')).body;
    expect(plan.totals.attempts).toBe(1);
    expect((await get('/openai/gpt-4o/overview?provider=mistral')).body.totals.attempts).toBe(0);

    await get('/openai/gpt-4o/overview?range=90d').expect(400);
    await get('/openai/nope/overview').expect(404);
  });

  it('turns models on and off for the caller’s connections only', async () => {
    const patch = (changes: object[]) =>
      api().patch('/api/v1/models/selection').set('x-api-key', TEST_API_KEY).send({ changes });
    const active = async () =>
      (await get('?active=true').expect(200)).body.models.map((model: ModelItem) => model.id);

    await patch([{ connection_id: 'store-conn', activate: ['gpt-4o-mini'] }]).expect(200);
    expect(await active()).toEqual(['openai/gpt-4o', 'openai/gpt-4o-mini']);
    // One wrong change, and none of them is made.
    await patch([
      { connection_id: 'store-conn', deactivate: ['gpt-4o'] },
      { connection_id: 'store-other', deactivate: ['gpt-4o'] },
    ]).expect(404);
    await patch([{ connection_id: 'store-conn', activate: ['nope'] }]).expect(400);
    await patch([]).expect(400);
    await patch([{ connection_id: 'store-conn', enable: ['gpt-4o'] }]).expect(400);
    expect(await active()).toHaveLength(2);
    // The key routes to gpt-4o-mini: turning it off is refused until the change says so.
    await patch([{ connection_id: 'store-conn', models: ['gpt-4o'] }]).expect(409);
    await api()
      .patch('/api/v1/models/selection')
      .set('x-api-key', TEST_API_KEY)
      .send({
        changes: [{ connection_id: 'store-conn', models: ['gpt-4o'] }],
        without_replacement: true,
      })
      .expect(200);
    expect(await active()).toEqual(['openai/gpt-4o']);
  });

  it('reads and replaces the models of one connection', async () => {
    const path = '/api/v1/providers/connections/store-conn/models';
    const put = (body: object) => api().put(path).set('x-api-key', TEST_API_KEY).send(body);
    const read = (await api().get(path).set('x-api-key', TEST_API_KEY).expect(200)).body;
    expect(read).toMatchObject({ connection_id: 'store-conn', provider: 'openai', all: false });
    expect(read.models).toEqual([
      { id: 'gpt-4o', name: 'GPT-4o', active: true, is_new: false },
      { id: 'gpt-4o-mini', name: 'GPT-4o mini', active: false, is_new: false },
    ]);
    // The provider adds a model: it is new, and stays off.
    await ds.query(
      `UPDATE "tenant_providers"
          SET "cached_models" = ("cached_models"::jsonb || $1::jsonb)::text WHERE "id" = 'store-conn'`,
      [JSON.stringify([{ id: 'gpt-9', displayName: 'GPT-9', provider: 'openai' }])],
    );
    const later = (await api().get(path).set('x-api-key', TEST_API_KEY).expect(200)).body;
    expect(later.models[2]).toMatchObject({ id: 'gpt-9', active: false, is_new: true });

    const chosen = (await put({ models: ['gpt-9'] }).expect(200)).body;
    expect(chosen.models.map((model: { active: boolean }) => model.active)).toEqual([
      false,
      false,
      true,
    ]);
    expect((await put({ models: null }).expect(200)).body.all).toBe(true);
    await put({}).expect(400);
    await put({ models: ['nope'] }).expect(400);
    const other = '/api/v1/providers/connections/store-other/models';
    await api().get(other).set('x-api-key', TEST_API_KEY).expect(404);
    await api().put(other).set('x-api-key', TEST_API_KEY).send({ models: null }).expect(404);
    await api()
      .get(path)
      .set('x-api-key', TEST_API_KEY)
      .set('x-test-user-id', 'store-no-tenant')
      .expect(404);
    await api()
      .put(path)
      .set('x-api-key', TEST_API_KEY)
      .set('x-test-user-id', 'store-no-tenant')
      .send({ models: null })
      .expect(404);
  });

  it('connects a provider for the models asked for, and no other', async () => {
    const connect = (body: object) =>
      api()
        .post('/api/v1/routing/test-agent/providers')
        .set('x-api-key', TEST_API_KEY)
        .send({ provider: 'anthropic', apiKey: 'sk-ant-api03-get', ...body });
    const row = async (id: string) =>
      (await ds.query(`SELECT "model_selection" FROM "tenant_providers" WHERE "id" = $1`, [id]))[0]
        .model_selection;
    const { id } = (await connect({ models: ['claude-a'] }).expect(201)).body;
    expect(await row(id)).toMatchObject({ models: ['claude-a'], initial: ['claude-a'] });
    // The same key for another model: both stay on.
    await connect({ models: ['claude-b'] }).expect(201);
    expect((await row(id)).models).toEqual(['claude-a', 'claude-b']);
    // Without a choice, the connection keeps the one it has.
    await connect({}).expect(201);
    expect((await row(id)).models).toEqual(['claude-a', 'claude-b']);
    await connect({ models: [] }).expect(400);
  });

  it('gives an account without a tenant the catalogue and no usage', async () => {
    const { models } = (await get('?active=true', 'store-no-tenant').expect(200)).body;
    expect(models).toEqual([]);
    expect((await get('/usage', 'store-no-tenant').expect(200)).body).toEqual({
      models: [],
      connections: [],
    });
  });
});
