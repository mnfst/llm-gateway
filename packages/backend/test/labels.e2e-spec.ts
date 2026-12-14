/**
 * Labels end to end (Spec 01, sprint S2): key labels, the x-manifest-labels
 * header, M301, the bulk route and GET /labels, against a real database.
 */
import { INestApplication } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY, TEST_TENANT_ID } from './helpers';

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const admin = (test: request.Test) => test.set('x-api-key', TEST_API_KEY);

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  await admin(api().post('/api/v1/routing/test-agent/providers'))
    .send({ provider: 'openai', apiKey: 'sk-fake-test-key' })
    .expect(201);
});

afterAll(async () => {
  jest.restoreAllMocks();
  await app.close();
});

/** Sends one proxy request that Manifest refuses with M300 before any provider call. */
function refusedRequest(labelsHeader?: string): request.Test {
  const req = api()
    .post('/v1/chat/completions')
    .set('Authorization', `Bearer ${TEST_OTLP_KEY}`);
  if (labelsHeader !== undefined) req.set('x-manifest-labels', labelsHeader);
  return req.send({});
}

async function newestRequest(): Promise<{
  id: string;
  labels: Record<string, string>;
  error_code: string | null;
  agent_name: string;
}> {
  // The terminal write is asynchronous: wait for the row to settle.
  for (let i = 0; i < 50; i++) {
    const rows = await ds.query(
      `SELECT id, labels, error_code, agent_name, status FROM requests
       WHERE tenant_id = $1 ORDER BY timestamp DESC, id DESC LIMIT 1`,
      [TEST_TENANT_ID],
    );
    if (rows[0] && rows[0].status !== 'pending') return rows[0];
    await delay(50);
  }
  throw new Error('No settled request row');
}

async function setKeyLabels(name: string, labels: Record<string, string>): Promise<void> {
  await admin(api().patch(`/api/v1/agents/${name}`)).send({ labels }).expect(200);
}

describe('key labels on PATCH and POST /agents', () => {
  it('saves labels and returns them (S2-UT1)', async () => {
    const res = await admin(api().patch('/api/v1/agents/test-agent'))
      .send({ labels: { team: 'growth', user: 'demo', client: 'acme' } })
      .expect(200);
    expect(res.body.labels).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
    const detail = await admin(api().get('/api/v1/agents/test-agent')).expect(200);
    expect(detail.body.agent.labels).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
  });

  it('refuses invalid labels with a message that names the problem', async () => {
    const res = await admin(api().patch('/api/v1/agents/test-agent'))
      .send({ labels: { 'my project': 'x' } })
      .expect(400);
    expect(JSON.stringify(res.body.message)).toContain('contains a space');
  });

  it('creates a key with 10 labels and refuses 11 or a name with a space (S2-UT10)', async () => {
    const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v']));
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'ten-labels', labels: ten })
      .expect(201);
    expect(created.body.agent.labels).toEqual(ten);

    const eleven = await admin(api().post('/api/v1/agents'))
      .send({ name: 'eleven-labels', labels: { ...ten, n10: 'v' } })
      .expect(400);
    expect(JSON.stringify(eleven.body.message)).toContain('at most 10 labels');

    const spaced = await admin(api().post('/api/v1/agents'))
      .send({ name: 'spaced-labels', labels: { 'my project': 'x' } })
      .expect(400);
    expect(JSON.stringify(spaced.body.message)).toContain('contains a space');
  });
});

describe('labels on proxied requests', () => {
  beforeAll(async () => {
    await setKeyLabels('test-agent', { team: 'growth', user: 'demo', client: 'acme' });
  });

  it('copies the key labels onto the request and its attempt (S2-UT2)', async () => {
    const fetchOriginal = global.fetch;
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url !== 'https://api.openai.com/v1/chat/completions') return fetchOriginal(url, init);
      return Response.json({
        model: 'gpt-4o-mini',
        choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3, completion_tokens: 1 },
      });
    });
    try {
      await api()
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
        .send({ model: 'openai/gpt-4o-mini', messages: [{ role: 'user', content: 'ping' }] })
        .expect(200);
    } finally {
      fetchSpy.mockRestore();
    }
    const row = await newestRequest();
    const expected = { team: 'growth', user: 'demo', client: 'acme' };
    expect(row.labels).toEqual(expected);
    let attempts: Array<{ labels: Record<string, string> }> = [];
    for (let i = 0; i < 50 && attempts.length === 0; i++) {
      attempts = await ds.query(`SELECT labels FROM agent_messages WHERE request_id = $1`, [
        row.id,
      ]);
      if (attempts.length === 0) await delay(50);
    }
    expect(attempts.length).toBeGreaterThan(0);
    for (const attempt of attempts) expect(attempt.labels).toEqual(expected);
  });

  it('lets the header override the key by name (S2-UT3)', async () => {
    await refusedRequest('project=weflayr,user=bruno').expect(400);
    const row = await newestRequest();
    expect(row.error_code).toBe('M300');
    expect(row.labels).toEqual({
      team: 'growth',
      user: 'bruno',
      client: 'acme',
      project: 'weflayr',
    });
  });

  it.each([
    ['Project=x', 'has uppercase letters'],
    ['project', 'has no "="'],
    ['project=', 'is empty'],
    ['=x', 'has no name'],
    ['my project=x', 'contains a space'],
    ['a=1,a=2', 'appears twice'],
    [Array.from({ length: 11 }, (_, i) => `n${i}=v`).join(','), 'the limit is 10'],
  ])('refuses %j with M301 and records it (S2-UT4)', async (header, clause) => {
    const res = await refusedRequest(header).expect(400);
    expect(res.body.error.message).toContain('M301');
    expect(res.body.error.message).toContain(clause);
    const row = await newestRequest();
    expect(row.error_code).toBe('M301');
    expect(row.labels).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
  });

  it('decodes a percent-encoded comma (S2-UT5)', async () => {
    await refusedRequest('project=a%2Cb').expect(400);
    const row = await newestRequest();
    expect(row.error_code).toBe('M300');
    expect(row.labels.project).toBe('a,b');
  });

  it('applies changed labels and a rename to the next request, never to past rows (S2-UT6)', async () => {
    await refusedRequest('project=before');
    const before = await newestRequest();

    await setKeyLabels('test-agent', { team: 'data' });
    await refusedRequest();
    expect((await newestRequest()).labels).toEqual({ team: 'data' });

    await admin(api().patch('/api/v1/agents/test-agent')).send({ name: 'demo-renamed' }).expect(200);
    try {
      await refusedRequest();
      expect((await newestRequest()).agent_name).toBe('demo-renamed');
    } finally {
      await admin(api().patch('/api/v1/agents/demo-renamed')).send({ name: 'test-agent' }).expect(200);
    }

    const [past] = await ds.query(`SELECT labels FROM requests WHERE id = $1`, [before.id]);
    expect(past.labels).toEqual({ team: 'growth', user: 'demo', client: 'acme', project: 'before' });
    await setKeyLabels('test-agent', { team: 'growth', user: 'demo', client: 'acme' });
  });
});

describe('GET /api/v1/labels (S2-UT7)', () => {
  it('lists key and header pairs, and a header-only pair after its first request', async () => {
    await refusedRequest('ticket=t-42');
    let names: string[] = [];
    let ticket: { values: Array<{ value: string; key_count: number }> } | undefined;
    for (let i = 0; i < 50 && !ticket; i++) {
      const res = await admin(api().get('/api/v1/labels')).expect(200);
      names = res.body.map((entry: { name: string }) => entry.name);
      ticket = res.body.find((entry: { name: string }) => entry.name === 'ticket');
      if (!ticket) await delay(50);
    }
    expect(names).toEqual(expect.arrayContaining(['team', 'user', 'client', 'project', 'ticket']));
    expect(ticket!.values).toEqual([expect.objectContaining({ value: 't-42', key_count: 0 })]);
  });
});

describe('POST /api/v1/agent-labels/bulk (S2-UT8)', () => {
  beforeAll(async () => {
    await admin(api().post('/api/v1/agents')).send({ name: 'bulk-a' }).expect(201);
    await admin(api().post('/api/v1/agents')).send({ name: 'bulk-b' }).expect(201);
  });

  async function labelsOf(name: string): Promise<Record<string, string>> {
    const res = await admin(api().get(`/api/v1/agents/${name}`)).expect(200);
    return res.body.agent.labels;
  }

  it('sets a label on both keys', async () => {
    const res = await admin(api().post('/api/v1/agent-labels/bulk'))
      .send({ agents: ['bulk-a', 'bulk-b'], set: { project: 'x' } })
      .expect(201);
    expect(res.body).toEqual({ updated: 2 });
    expect(await labelsOf('bulk-a')).toEqual({ project: 'x' });
    expect(await labelsOf('bulk-b')).toEqual({ project: 'x' });
  });

  it('refuses the whole batch when one key would pass 10 labels', async () => {
    const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, 'v']));
    await setKeyLabels('bulk-a', ten);
    const res = await admin(api().post('/api/v1/agent-labels/bulk'))
      .send({ agents: ['bulk-a', 'bulk-b'], set: { fresh: 'v' } })
      .expect(400);
    expect(res.body.message).toBe('Key "bulk-a" would hold 11 labels. A key holds at most 10.');
    expect(await labelsOf('bulk-a')).toEqual(ten);
    expect(await labelsOf('bulk-b')).toEqual({ project: 'x' });
  });

  it('answers 404 for an unknown key and changes nothing', async () => {
    const res = await admin(api().post('/api/v1/agent-labels/bulk'))
      .send({ agents: ['bulk-b', 'ghost'], unset: ['project'] })
      .expect(404);
    expect(res.body.message).toBe('Key "ghost" not found');
    expect(await labelsOf('bulk-b')).toEqual({ project: 'x' });
  });
});
