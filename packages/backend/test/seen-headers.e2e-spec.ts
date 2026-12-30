import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import { SeenHeader } from '../src/routing/header-tiers/seen-headers.service';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';

let app: INestApplication;
let ds: DataSource;
const foreignTenant = uuid();

async function addAgent(
  name: string,
  { tenantId = TEST_TENANT_ID, deleted = false, playground = false } = {},
): Promise<string> {
  const id = uuid();
  await ds.query(
    `INSERT INTO agents (id, tenant_id, name, display_name, deleted_at, is_playground)
     VALUES ($1, $2, $3, $3, CASE WHEN $4 THEN NOW() END, $5)`,
    [id, tenantId, name, deleted, playground],
  );
  return id;
}

/** `count` attempts, one second apart, the newest `age` ago. */
async function addAttempts(
  agentId: string,
  agentName: string,
  headers: Record<string, string> | null,
  { tenantId = TEST_TENANT_ID, count = 1, age = '1 hour', sdk = null as string | null } = {},
): Promise<void> {
  await ds.query(
    `INSERT INTO agent_messages
       (id, tenant_id, agent_id, agent_name, timestamp, status, request_headers, caller_attribution)
     SELECT gen_random_uuid()::text, $1, $2, $3,
            NOW() - $4::interval - i * INTERVAL '1 second', 'ok', $5, $6
     FROM generate_series(1, $7::int) i`,
    [
      tenantId,
      agentId,
      agentName,
      age,
      headers && JSON.stringify(headers),
      sdk && JSON.stringify({ sdk }),
      count,
    ],
  );
}

async function seen(agentName: string, query = ''): Promise<SeenHeader[]> {
  const res = await request(app.getHttpServer())
    .get(`/api/v1/routing/${agentName}/seen-headers${query}`)
    .set('x-api-key', TEST_API_KEY)
    .expect(200);
  return res.body as SeenHeader[];
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await ds.query(`INSERT INTO tenants (id, name) VALUES ($1, $1)`, [foreignTenant]);
}, 30000);

afterAll(async () => {
  await app.close();
});

describe('GET /api/v1/routing/:agentName/seen-headers', () => {
  it('counts each header, its top 3 values by frequency, and its SDKs', async () => {
    const id = await addAgent('sh-main');
    await addAttempts(id, 'sh-main', { 'x-app': 'a' }, { count: 2, sdk: 'openai-js' });
    await addAttempts(id, 'sh-main', { 'x-app': 'b', 'x-env': 'prod' }, { count: 4, sdk: 'curl' });
    await addAttempts(id, 'sh-main', { 'x-app': 'c' }, { count: 3 });
    await addAttempts(id, 'sh-main', { 'x-app': 'd' });
    await addAttempts(id, 'sh-main', null);
    await addAttempts(id, 'sh-main', { 'x-old': '1' }, { age: '8 days' });

    expect(await seen('sh-main')).toEqual([
      { key: 'x-app', count: 10, top_values: ['b', 'c', 'a'], sdks: ['curl', 'openai-js'] },
      { key: 'x-env', count: 4, top_values: ['prod'], sdks: ['curl'] },
    ]);
  });

  it('follows a renamed agent', async () => {
    const id = await addAgent('sh-before');
    await addAttempts(id, 'sh-before', { 'x-renamed': '1' });
    await request(app.getHttpServer())
      .patch('/api/v1/agents/sh-before')
      .set('x-api-key', TEST_API_KEY)
      .send({ name: 'sh-after' })
      .expect(200);

    expect((await seen('sh-after')).map((h) => h.key)).toEqual(['x-renamed']);
    expect(await seen('sh-before')).toEqual([]);
  });

  it('keeps suggesting the headers of a deleted agent to its namesake', async () => {
    const retired = await addAgent('sh-again', { deleted: true });
    await addAttempts(retired, 'sh-again', { 'x-first': '1' }, { count: 2 });
    const live = await addAgent('sh-again');
    await addAttempts(live, 'sh-again', { 'x-second': '1' });

    expect((await seen('sh-again')).map((h) => h.key)).toEqual(['x-first', 'x-second']);
  });

  it('answers for a playground agent, whose attempts carry no headers', async () => {
    const id = await addAgent('sh-playground', { playground: true });
    await addAttempts(id, 'sh-playground', null);
    expect(await seen('sh-playground')).toEqual([]);
  });

  it('never reads another tenant, by name or tenant-wide', async () => {
    // A name no other test reads: the service caches each answer for 5 minutes.
    const own = await addAgent('sh-shared');
    await addAttempts(own, 'sh-shared', { 'x-own': '1' });
    const foreign = await addAgent('sh-shared', { tenantId: foreignTenant });
    await addAttempts(foreign, 'sh-shared', { 'x-foreign': '1' }, { tenantId: foreignTenant });

    expect((await seen('sh-shared')).map((h) => h.key)).toEqual(['x-own']);
    const keys = (await seen('sh-shared', '?scope=all')).map((h) => h.key);
    expect(keys).toEqual(expect.arrayContaining(['x-own', 'x-app', 'x-first', 'x-second']));
    expect(keys).not.toContain('x-foreign');
    expect(keys).not.toContain('x-old');
  });

  it('reads the latest 20,000 attempts with headers of a very busy agent', async () => {
    const id = await addAgent('sh-busy');
    await addAttempts(id, 'sh-busy', { 'x-new': '1' }, { count: 20_000 });
    await addAttempts(id, 'sh-busy', null, { count: 5 });
    await addAttempts(id, 'sh-busy', { 'x-older': '1' }, { age: '3 days' });
    expect(await seen('sh-busy')).toEqual([
      { key: 'x-new', count: 20_000, top_values: ['1'], sdks: [] },
    ]);
  });
});
