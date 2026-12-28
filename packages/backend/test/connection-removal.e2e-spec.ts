/**
 * Removing a connection against a real database: the same result for the last
 * key of a provider, one key among several, a subscription, a local model and a
 * custom provider. The secret leaves the database, the history stays, and the
 * name can be used again.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import { encrypt, getEncryptionSecret } from '../src/common/utils/crypto.util';
import {
  createTestApp,
  TEST_AGENT_ID,
  TEST_API_KEY,
  TEST_OTLP_KEY,
  TEST_TENANT_ID,
} from './helpers';
import { ProviderService } from '../src/routing/routing-core/provider.service';

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const remove = (id: string, body: object = {}) =>
  api().delete(`/api/v1/providers/connections/${id}`).set('x-api-key', TEST_API_KEY).send(body);
const row = async (id: string) =>
  (
    await ds.query(
      `SELECT is_active, api_key_encrypted, removed_at FROM tenant_providers WHERE id = $1`,
      [id],
    )
  )[0];
const access = async (id: string) =>
  Number(
    (
      await ds.query(
        `SELECT COUNT(*) AS n FROM agent_enabled_providers WHERE tenant_provider_id = $1`,
        [id],
      )
    )[0].n,
  );
const attempts = async (id: string) =>
  Number(
    (
      await ds.query(`SELECT COUNT(*) AS n FROM agent_messages WHERE tenant_provider_id = $1`, [id])
    )[0].n,
  );

const MODEL = {
  id: 'mistral-large',
  displayName: 'Mistral Large',
  provider: 'mistral',
  authType: 'api_key',
};
const CONNECTIONS: Array<[id: string, provider: string, authType: string, label: string]> = [
  ['cr-last', 'mistral', 'api_key', 'Default'],
  ['cr-one', 'groq', 'api_key', 'A'],
  ['cr-two', 'groq', 'api_key', 'B'],
  ['cr-sub', 'anthropic', 'subscription', 'Default'],
  ['cr-local', 'ollama', 'local', 'Default'],
  ['cr-custom', 'custom:c0ffee00-0000-4000-8000-00000000c0de', 'api_key', 'Default'],
];

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await ds.query(
    `INSERT INTO custom_providers (id, tenant_id, name, base_url, models) VALUES ('c0ffee00-0000-4000-8000-00000000c0de', $1, 'Lab', 'https://lab.example.com/v1', '[]')`,
    [TEST_TENANT_ID],
  );
  for (const [id, provider, authType, label] of CONNECTIONS) {
    await ds.query(
      `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, api_key_encrypted, is_active, cached_models)
       VALUES ($1, $2, $3, $4, $5, $6, true, $7)`,
      [
        id,
        TEST_TENANT_ID,
        provider,
        authType,
        label,
        encrypt(`secret-${id}`, getEncryptionSecret()),
        JSON.stringify(id === 'cr-last' ? [MODEL] : []),
      ],
    );
    await ds.query(
      `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1, $2)`,
      [TEST_AGENT_ID, id],
    );
    await ds.query(
      `INSERT INTO agent_messages (id, tenant_id, agent_id, timestamp, status, model, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, agent_name, user_id, cost_usd, tenant_provider_id, provider, auth_type, provider_key_label)
       VALUES ($1, $2, $3, NOW(), 'ok', 'm', 1, 1, 0, 0, 'test-agent', 'test-user-001', 0.001, $4, $5, $6, $7)`,
      [uuid(), TEST_TENANT_ID, TEST_AGENT_ID, id, provider, authType, label],
    );
  }
});

afterAll(async () => {
  await ds.query(`DELETE FROM tier_assignments WHERE id = 'cr-tier'`);
  await app.close();
});

describe('DELETE /api/v1/providers/connections/:id', () => {
  it('refuses to remove a connection a route still needs, unless told what to do', async () => {
    await ds.query(
      `INSERT INTO tier_assignments (id, agent_id, tier, override_route) VALUES ('cr-tier', $1, 'cr-tier', $2)`,
      [
        TEST_AGENT_ID,
        JSON.stringify({ provider: 'mistral', authType: 'api_key', model: 'mistral-large' }),
      ],
    );
    const refused = await remove('cr-last').expect(409);
    expect(refused.body.uses).toEqual([
      expect.objectContaining({
        key: 'test-agent',
        route: expect.objectContaining({ model: 'mistral-large' }),
      }),
    ]);
    expect((await row('cr-last')).removed_at).toBeNull();
    await ds.query(`DELETE FROM tier_assignments WHERE id = 'cr-tier'`);
  });

  it('removes every kind of connection the same way', async () => {
    for (const [id] of CONNECTIONS) {
      const res = await remove(id).expect(200);
      expect(res.body).toEqual({ ok: true, changes: [], undo: null });
      const after = await row(id);
      expect(after).toEqual({
        is_active: false,
        api_key_encrypted: null,
        removed_at: expect.any(Date),
      });
      expect(await access(id)).toBe(0);
      expect(await attempts(id)).toBe(1);
    }
    const secrets = await ds.query(
      `SELECT COUNT(*) AS n FROM tenant_providers WHERE id = ANY($1) AND api_key_encrypted IS NOT NULL`,
      [CONNECTIONS.map(([id]) => id)],
    );
    expect(Number(secrets[0].n)).toBe(0);
  });

  it('forgets a removed connection everywhere a key reaches one', async () => {
    await remove('cr-one').expect(404);
    const listed = await api().get('/api/v1/providers').set('x-api-key', TEST_API_KEY).expect(200);
    const ids = listed.body.providers.flatMap((group: { connections: { id: string }[] }) =>
      group.connections.map((c) => c.id),
    );
    expect(ids).not.toContain('cr-one');
    const forKey = await api()
      .get('/api/v1/routing/test-agent/providers')
      .set('x-api-key', TEST_API_KEY)
      .expect(200);
    expect(JSON.stringify(forKey.body)).not.toContain('cr-one');
    await api()
      .put(`/api/v1/agents/test-agent/enabled-providers/cr-one`)
      .set('x-api-key', TEST_API_KEY)
      .expect(404);
  });

  it('lets the name be used again', async () => {
    await ds.query(
      `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, is_active) VALUES ('cr-again', $1, 'mistral', 'api_key', 'Default', true)`,
      [TEST_TENANT_ID],
    );
    expect((await row('cr-again')).removed_at).toBeNull();
    await ds.query(`DELETE FROM tenant_providers WHERE id = 'cr-again'`);
  });

  it('removes a custom provider with its last connection, and frees its name', async () => {
    const [custom] = await ds.query(
      `SELECT removed_at FROM custom_providers WHERE id = 'c0ffee00-0000-4000-8000-00000000c0de'`,
    );
    expect(custom.removed_at).toEqual(expect.any(Date));
    const listed = await api()
      .get('/api/v1/routing/test-agent/custom-providers')
      .set('x-api-key', TEST_API_KEY)
      .expect(200);
    expect(listed.body.map((cp: { id: string }) => cp.id)).not.toContain(
      'c0ffee00-0000-4000-8000-00000000c0de',
    );
    const created = await api()
      .post('/api/v1/routing/test-agent/custom-providers')
      .set('x-api-key', TEST_API_KEY)
      .send({
        name: 'Lab',
        base_url: 'https://lab.example.com/v1',
        apiKey: 'lab-key-12345',
        models: [{ model_name: 'lab-1' }],
      })
      .expect(201);
    expect(created.body.id).not.toBe('c0ffee00-0000-4000-8000-00000000c0de');
    await api()
      .post('/api/v1/routing/test-agent/providers')
      .set('x-api-key', TEST_API_KEY)
      .send({ provider: 'custom:c0ffee00-0000-4000-8000-00000000c0de', apiKey: 'lab-key-12345' })
      .expect(404);

    // The connection the requests went through is still there to name them.
    expect(await attempts('cr-custom')).toBe(1);
    expect((await row('cr-custom')).removed_at).toEqual(expect.any(Date));
  });

  it('does not let an agent bring back a subscription the user removed', async () => {
    const res = await api()
      .post('/api/v1/routing/subscription-providers')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .send({ providers: [{ provider: 'anthropic' }] })
      .expect(200);
    expect(res.body.registered).toBe(0);
    const live = await ds.query(
      `SELECT COUNT(*) AS n FROM tenant_providers WHERE tenant_id = $1 AND provider = 'anthropic' AND auth_type = 'subscription' AND removed_at IS NULL`,
      [TEST_TENANT_ID],
    );
    expect(Number(live[0].n)).toBe(0);
  });

  it('lets a key refresh the token of a subscription connected again under the same name', async () => {
    await ds.query(
      `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, api_key_encrypted, is_active)
       VALUES ('cr-sub-again', $1, 'anthropic', 'subscription', 'Default', $2, true)`,
      [TEST_TENANT_ID, encrypt('old-token', getEncryptionSecret())],
    );
    await ds.query(
      `INSERT INTO agent_enabled_providers (agent_id, tenant_provider_id) VALUES ($1, 'cr-sub-again')`,
      [TEST_AGENT_ID],
    );
    const providers = app.get(ProviderService);
    await expect(
      providers.agentMayReportSubscriptionToken(TEST_AGENT_ID, TEST_TENANT_ID, 'anthropic'),
    ).resolves.toBe(true);
    await providers.withSubscriptionCredentialLock(
      TEST_TENANT_ID,
      'anthropic',
      'Default',
      async ({ writeRaw }) => writeRaw('new-token'),
    );
    expect((await row('cr-sub')).api_key_encrypted).toBeNull();
    expect((await row('cr-sub-again')).api_key_encrypted).not.toBeNull();
  });
});

describe('A removed connection in the history', () => {
  it('stays in the filters of the Requests log while its requests do', async () => {
    const plain = await api().get('/api/v1/providers').set('x-api-key', TEST_API_KEY).expect(200);
    const ids = (body: { providers: { connections: { id: string }[] }[] }) =>
      body.providers.flatMap((group) => group.connections.map((c) => c.id));
    expect(ids(plain.body)).not.toContain('cr-last');

    const withHistory = await api()
      .get('/api/v1/providers?include_removed=true')
      .set('x-api-key', TEST_API_KEY)
      .expect(200);
    const removed = withHistory.body.providers
      .flatMap((group: { connections: { id: string; removed_at?: string }[] }) => group.connections)
      .find((c: { id: string }) => c.id === 'cr-last');
    expect(removed.removed_at).toEqual(expect.any(String));
    const custom = withHistory.body.providers.find(
      (group: { provider: string }) =>
        group.provider === 'custom:c0ffee00-0000-4000-8000-00000000c0de',
    );
    expect(custom.display_name).toBe('Lab');
  });

  it('counts by connection, so one made again under its name starts with no history', async () => {
    await ds.query(
      `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, is_active) VALUES ('cr-last-again', $1, 'mistral', 'api_key', 'Default', true)`,
      [TEST_TENANT_ID],
    );
    const res = await api()
      .get('/api/v1/overview/autofix-per-provider?range=7d')
      .set('x-api-key', TEST_API_KEY)
      .expect(200);
    const mistral = res.body.filter((row: { provider: string }) => row.provider === 'mistral');
    expect(mistral).toEqual([
      expect.objectContaining({
        connection_id: 'cr-last',
        removed_at: expect.any(String),
        attempts: 1,
        cost_usd: 0.001,
      }),
    ]);
    const lab = res.body.find(
      (row: { provider: string }) => row.provider === 'custom:c0ffee00-0000-4000-8000-00000000c0de',
    );
    expect(lab.provider_name).toBe('Lab');
    await ds.query(`DELETE FROM tenant_providers WHERE id = 'cr-last-again'`);
  });
});

describe('DELETE /api/v1/providers/connections/:id/history', () => {
  const erase = (id: string, query = '?confirm=true') =>
    api()
      .delete(`/api/v1/providers/connections/${id}/history${query}`)
      .set('x-api-key', TEST_API_KEY);

  it('asks for confirmation, and only erases a removed connection', async () => {
    await erase('cr-last', '').expect(400);
    await ds.query(
      `INSERT INTO tenant_providers (id, tenant_id, provider, auth_type, label, is_active) VALUES ('cr-live', $1, 'xai', 'api_key', 'Default', true)`,
      [TEST_TENANT_ID],
    );
    await erase('cr-live').expect(400);
    await erase('cr-nobody').expect(404);
  });

  it('deletes the attempts and the connection', async () => {
    await erase('cr-last').expect(200);
    expect(await attempts('cr-last')).toBe(0);
    expect(await row('cr-last')).toBeUndefined();
    expect(await attempts('cr-two')).toBe(1);
  });
});
