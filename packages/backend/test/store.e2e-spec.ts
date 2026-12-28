/**
 * The store against a real database: GET /api/v1/models, /models/:maker/:slug
 * and /models/usage. One line per model whoever serves it, and nothing of
 * another tenant's connections or usage.
 */
import { INestApplication } from '@nestjs/common';
import type { ModelItem } from 'manifest-shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';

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
  await connect('store-conn', TEST_TENANT_ID, { models: ['gpt-4o'], initial: null });
  await connect('store-other', 'store-b', null);
  await insertAttempt('u1', TEST_TENANT_ID, { tenant_provider_id: 'store-conn' });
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

  it('reads one model, or says there is none', async () => {
    expect((await get('/openai/gpt-4o').expect(200)).body.name).toBe('GPT-4o');
    await get('/openai/nope').expect(404);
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

  it('gives an account without a tenant the catalogue and no usage', async () => {
    const { models } = (await get('?active=true', 'store-no-tenant').expect(200)).body;
    expect(models).toEqual([]);
    expect((await get('/usage', 'store-no-tenant').expect(200)).body).toEqual({
      models: [],
      connections: [],
    });
  });
});
