/**
 * Onboarding with a default key end to end (Spec 01, sprint S7): a new user
 * gets one key named "default", once, whatever the number of parallel calls;
 * the key routes; a deleted default key is never recreated (C10).
 */
import { INestApplication } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY } from './helpers';

jest.setTimeout(30_000);

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const asUser = (test: request.Test, userId: string) =>
  test.set('x-api-key', TEST_API_KEY).set('x-test-user-id', userId);

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
});

afterAll(async () => {
  await app.close();
});

async function keysOf(userId: string): Promise<Array<{ name: string; deleted: boolean }>> {
  return ds.query(
    `SELECT a.name, a.deleted_at IS NOT NULL AS deleted FROM agents a
     JOIN tenants t ON t.id = a.tenant_id
     WHERE t.owner_user_id = $1 AND a.is_playground = false ORDER BY a.created_at`,
    [userId],
  );
}

describe('POST /api/v1/agents/ensure-default', () => {
  it('gives a new user one key, which routes, and never recreates it once deleted', async () => {
    const userId = `s7-user-${randomUUID()}`;

    const first = await asUser(api().post('/api/v1/agents/ensure-default'), userId).expect(201);
    expect(first.body.agent).toMatchObject({
      name: 'default',
      display_name: 'default',
      agent_category: null,
      agent_platform: null,
      labels: {},
    });
    const secret = first.body.apiKey as string;
    expect(secret).toMatch(/^mnfst_/);

    const second = await asUser(api().post('/api/v1/agents/ensure-default'), userId).expect(201);
    expect(second.body).toEqual({ agent: null });
    expect(await keysOf(userId)).toEqual([{ name: 'default', deleted: false }]);

    const [agent] = await ds.query(
      `SELECT a.id, a.record_messages, a.autofix_enabled FROM agents a
       JOIN tenants t ON t.id = a.tenant_id WHERE t.owner_user_id = $1 AND a.name = 'default'`,
      [userId],
    );
    expect(agent).toMatchObject({ record_messages: true, autofix_enabled: null });

    // The returned secret authenticates proxy requests for the key.
    const proxied = await api()
      .post('/v1/chat/completions')
      .set('Authorization', `Bearer ${secret}`)
      .send({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] });
    expect(proxied.status).not.toBe(401);
    let recorded = 0;
    for (let i = 0; i < 100 && recorded === 0; i++) {
      const rows = await ds.query(`SELECT id FROM requests WHERE agent_id = $1`, [agent.id]);
      recorded = rows.length;
      if (recorded === 0) await delay(50);
    }
    expect(recorded).toBe(1);

    await asUser(api().delete('/api/v1/agents/default'), userId).expect(200);
    const afterDelete = await asUser(api().post('/api/v1/agents/ensure-default'), userId).expect(
      201,
    );
    expect(afterDelete.body).toEqual({ agent: null });
    expect(await keysOf(userId)).toEqual([{ name: 'default', deleted: true }]);
  });

  it('S7-M2: ten parallel calls for one new user create exactly one key', async () => {
    const userId = `s7-user-${randomUUID()}`;
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => asUser(api().post('/api/v1/agents/ensure-default'), userId)),
    );
    expect(answers.map((a) => a.status)).toEqual(Array(10).fill(201));
    expect(answers.filter((a) => a.body.agent !== null)).toHaveLength(1);
    expect(await keysOf(userId)).toEqual([{ name: 'default', deleted: false }]);
    const keys = await ds.query(
      `SELECT k.id FROM agent_api_keys k JOIN tenants t ON t.id = k.tenant_id
       WHERE t.owner_user_id = $1`,
      [userId],
    );
    expect(keys).toHaveLength(1);
  });

  it('leaves an account that already has a key alone', async () => {
    const userId = `s7-user-${randomUUID()}`;
    await asUser(api().post('/api/v1/agents'), userId)
      .send({ name: 'my-app', agent_platform: 'claude-code' })
      .expect(201);
    const res = await asUser(api().post('/api/v1/agents/ensure-default'), userId).expect(201);
    expect(res.body).toEqual({ agent: null });
    const [agent] = await ds.query(
      `SELECT a.labels FROM agents a JOIN tenants t ON t.id = a.tenant_id
       WHERE t.owner_user_id = $1 AND a.name = 'my-app'`,
      [userId],
    );
    expect(agent.labels).toEqual({ tool: 'claude-code' });
  });
});

describe('POST /api/v1/agents/:agentName/test-request', () => {
  it('answers the outcome of one request through the key, recorded under it', async () => {
    const userId = `s7-user-${randomUUID()}`;
    await asUser(api().post('/api/v1/agents/ensure-default'), userId).expect(201);
    const res = await asUser(api().post('/api/v1/agents/default/test-request'), userId);
    expect(res.status).toBe(201);
    expect(res.body.agent).toBe('default');
    expect(typeof res.body.ok).toBe('boolean');
    await asUser(api().post('/api/v1/agents/nope/test-request'), userId).expect(404);
  });
});

describe('a tool on a key that already holds 10 labels (LEAD-D22)', () => {
  const tenLabels = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, `v${i}`]));
  const notice = (platform: string) =>
    `The key already holds 10 labels, so it does not get the label tool: ${platform}.`;

  it('keeps the tool without the label on create and on update, and says so', async () => {
    const userId = `s7-user-${randomUUID()}`;
    const created = await asUser(api().post('/api/v1/agents'), userId)
      .send({ name: 'full-key', agent_platform: 'hermes', labels: tenLabels })
      .expect(201);
    expect(created.body.notice).toBe(notice('hermes'));
    expect(created.body.agent).toMatchObject({ agent_platform: 'hermes', labels: tenLabels });

    const updated = await asUser(api().patch('/api/v1/agents/full-key'), userId)
      .send({ agent_platform: 'codex', agent_category: 'coding' })
      .expect(200);
    expect(updated.body).toMatchObject({ agent_platform: 'codex', notice: notice('codex') });
    expect(updated.body.labels).toEqual(tenLabels);

    const [agent] = await ds.query(
      `SELECT a.agent_platform, a.agent_category, a.labels FROM agents a
       JOIN tenants t ON t.id = a.tenant_id WHERE t.owner_user_id = $1 AND a.name = 'full-key'`,
      [userId],
    );
    expect(agent).toEqual({ agent_platform: 'codex', agent_category: 'coding', labels: tenLabels });

    // 11 labels the caller sent are still refused.
    await asUser(api().patch('/api/v1/agents/full-key'), userId)
      .send({ labels: { ...tenLabels, n10: 'v10' } })
      .expect(400);
  });
});

describe('the tool label gives a key its tool (S9-D6)', () => {
  const toolOf = async (userId: string, name: string) => {
    const [agent] = await ds.query(
      `SELECT a.agent_platform, a.agent_category, a.labels FROM agents a
       JOIN tenants t ON t.id = a.tenant_id WHERE t.owner_user_id = $1 AND a.name = $2`,
      [userId, name],
    );
    return agent;
  };

  it('follows a known tool label on create, PATCH and bulk, never an unknown one', async () => {
    const userId = `s9-user-${randomUUID()}`;
    const created = await asUser(api().post('/api/v1/agents'), userId)
      .send({ name: 'coder', labels: { tool: 'claude-code' } })
      .expect(201);
    expect(created.body.agent).toMatchObject({
      agent_platform: 'claude-code',
      agent_category: 'coding',
      labels: { tool: 'claude-code' },
    });
    expect(await toolOf(userId, 'coder')).toEqual({
      agent_platform: 'claude-code',
      agent_category: 'coding',
      labels: { tool: 'claude-code' },
    });

    // An unknown value is only a label.
    await asUser(api().post('/api/v1/agents'), userId)
      .send({ name: 'free', labels: { tool: 'cursor' } })
      .expect(201);
    expect(await toolOf(userId, 'free')).toMatchObject({
      agent_platform: null,
      agent_category: null,
    });

    const patched = await asUser(api().patch('/api/v1/agents/coder'), userId)
      .send({ labels: { tool: 'n8n', team: 'ops' } })
      .expect(200);
    expect(patched.body).toMatchObject({ agent_platform: 'n8n', agent_category: 'automation' });

    // Removing the tool label leaves the tool as it is.
    const removed = await asUser(api().patch('/api/v1/agents/coder'), userId)
      .send({ labels: { team: 'ops' } })
      .expect(200);
    expect(removed.body).not.toHaveProperty('agent_platform');
    expect(await toolOf(userId, 'coder')).toMatchObject({ agent_platform: 'n8n' });

    await asUser(api().post('/api/v1/agent-labels/bulk'), userId)
      .send({ agents: ['coder', 'free'], set: { tool: 'codex' } })
      .expect(201);
    expect(await toolOf(userId, 'free')).toMatchObject({
      agent_platform: 'codex',
      agent_category: 'coding',
    });
  });

  it('lets an explicit agent_platform win, which writes the label instead (S7-D1)', async () => {
    const userId = `s9-user-${randomUUID()}`;
    const created = await asUser(api().post('/api/v1/agents'), userId)
      .send({ name: 'both', agent_platform: 'hermes', labels: { tool: 'codex' } })
      .expect(201);
    expect(created.body.agent).toMatchObject({
      agent_platform: 'hermes',
      labels: { tool: 'codex' },
    });
    const updated = await asUser(api().patch('/api/v1/agents/both'), userId)
      .send({ agent_platform: 'openclaw' })
      .expect(200);
    expect(updated.body).toMatchObject({
      agent_platform: 'openclaw',
      labels: { tool: 'openclaw' },
    });
    expect(await toolOf(userId, 'both')).toMatchObject({
      agent_platform: 'openclaw',
      labels: { tool: 'openclaw' },
    });
  });
});
