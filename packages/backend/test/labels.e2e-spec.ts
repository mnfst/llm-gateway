/**
 * Labels end to end (Spec 01, sprint S2): key labels, the x-manifest-labels
 * header, M301, the bulk route and GET /labels, against a real database.
 */
import { INestApplication } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY, TEST_TENANT_ID } from './helpers';
import { TenantLabelsService } from '../src/labels/tenant-labels.service';

// Proxy writes settle asynchronously and the machine may be loaded.
jest.setTimeout(30_000);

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
  const req = api().post('/v1/chat/completions').set('Authorization', `Bearer ${TEST_OTLP_KEY}`);
  if (labelsHeader !== undefined) req.set('x-manifest-labels', labelsHeader);
  return req.send({});
}

interface RequestRow {
  id: string;
  labels: Record<string, string>;
  error_code: string | null;
  agent_name: string;
}

/**
 * Sends one proxy request and returns the one requests row it created. The row
 * is the only id absent from a snapshot taken just before the call, so two rows
 * with the same timestamp can never swap. It waits for the asynchronous
 * terminal write, and fails if the call created no row or more than one.
 */
async function sendAndFindRow<T>(send: () => PromiseLike<T>): Promise<{ res: T; row: RequestRow }> {
  const known: Array<{ id: string }> = await ds.query(
    `SELECT id FROM requests WHERE tenant_id = $1`,
    [TEST_TENANT_ID],
  );
  const before = new Set(known.map((r) => r.id));
  const res = await send();
  for (let i = 0; i < 200; i++) {
    const rows: Array<RequestRow & { status: string }> = await ds.query(
      `SELECT id, labels, error_code, agent_name, status FROM requests WHERE tenant_id = $1`,
      [TEST_TENANT_ID],
    );
    const created = rows.filter((r) => !before.has(r.id));
    if (created.length > 1)
      throw new Error(`Expected one new request row, found ${created.length}`);
    if (created.length === 1 && created[0].status !== 'pending') return { res, row: created[0] };
    await delay(50);
  }
  throw new Error('No settled request row');
}

async function setKeyLabels(name: string, labels: Record<string, string>): Promise<void> {
  await admin(api().patch(`/api/v1/agents/${name}`))
    .send({ labels })
    .expect(200);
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
    let row: RequestRow;
    try {
      ({ row } = await sendAndFindRow(() =>
        api()
          .post('/v1/chat/completions')
          .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
          .send({ model: 'openai/gpt-4o-mini', messages: [{ role: 'user', content: 'ping' }] })
          .expect(200),
      ));
    } finally {
      fetchSpy.mockRestore();
    }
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
    const { row } = await sendAndFindRow(() =>
      refusedRequest('project=weflayr,user=bruno').expect(400),
    );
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
    const { res, row } = await sendAndFindRow(() => refusedRequest(header).expect(400));
    expect(res.body.error.message).toContain('M301');
    expect(res.body.error.message).toContain(clause);
    expect(row.error_code).toBe('M301');
    expect(row.labels).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
  });

  it('decodes a percent-encoded comma (S2-UT5)', async () => {
    const { row } = await sendAndFindRow(() => refusedRequest('project=a%2Cb').expect(400));
    expect(row.error_code).toBe('M300');
    expect(row.labels.project).toBe('a,b');
  });

  it('applies changed labels and a rename to the next request, never to past rows (S2-UT6)', async () => {
    const { row: before } = await sendAndFindRow(() => refusedRequest('project=before'));

    await setKeyLabels('test-agent', { team: 'data' });
    expect((await sendAndFindRow(() => refusedRequest())).row.labels).toEqual({ team: 'data' });

    await admin(api().patch('/api/v1/agents/test-agent'))
      .send({ name: 'demo-renamed' })
      .expect(200);
    try {
      expect((await sendAndFindRow(() => refusedRequest())).row.agent_name).toBe('demo-renamed');
    } finally {
      await admin(api().patch('/api/v1/agents/demo-renamed'))
        .send({ name: 'test-agent' })
        .expect(200);
    }

    const [past] = await ds.query(`SELECT labels FROM requests WHERE id = $1`, [before.id]);
    expect(past.labels).toEqual({
      team: 'growth',
      user: 'demo',
      client: 'acme',
      project: 'before',
    });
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
    expect(res.body).toEqual({ updated: 2, changed: 2 });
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

describe('review fixes, round 2', () => {
  async function agentRow(
    name: string,
  ): Promise<{ labels: Record<string, string>; allowed_labels: Record<string, string[]> }> {
    const [row] = await ds.query(
      `SELECT labels, allowed_labels FROM agents
       WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, name],
    );
    return row;
  }

  it('refuses a bad label before the rename, so the PATCH changes nothing (S2-X5)', async () => {
    await admin(api().post('/api/v1/agents')).send({ name: 'fix-one' }).expect(201);
    await admin(api().patch('/api/v1/agents/fix-one'))
      .send({ allowed_labels: { project: ['demo'] } })
      .expect(200);
    const res = await admin(api().patch('/api/v1/agents/fix-one'))
      .send({ name: 'fix-one-renamed', agent_category: 'app', labels: { project: 'hack' } })
      .expect(400);
    expect(res.body.message).toBe(
      'Key "fix-one" carries project: hack, but hack is not among the allowed values of project: demo.',
    );
    const kept = await admin(api().get('/api/v1/agents/fix-one')).expect(200);
    expect(kept.body.agent).toMatchObject({ agent_name: 'fix-one', agent_category: null });
    const renamed = await admin(api().get('/api/v1/agents/fix-one-renamed')).expect(200);
    expect(renamed.body.agent).toBeNull();
    const list = await admin(api().get('/api/v1/agents')).expect(200);
    const names = (list.body.agents as Array<{ agent_name: string }>).map((a) => a.agent_name);
    expect(names).toContain('fix-one');
    expect(names).not.toContain('fix-one-renamed');
  });

  it('keeps a concurrent change of the field a PATCH did not send (S2-X6)', async () => {
    await admin(api().post('/api/v1/agents')).send({ name: 'fix-two' }).expect(201);
    for (let i = 0; i < 10; i++) {
      await Promise.all([
        admin(api().patch('/api/v1/agents/fix-two'))
          .send({ allowed_labels: { round: [`r${i}`] } })
          .expect(200),
        admin(api().post('/api/v1/agent-labels/bulk'))
          .send({ agents: ['fix-two'], set: { step: `s${i}` } })
          .expect(201),
      ]);
      const row = await agentRow('fix-two');
      expect(row.labels).toEqual({ step: `s${i}` });
      expect(row.allowed_labels).toEqual({ round: [`r${i}`] });
    }
  });

  it('reads a restricted name from own properties only (S2-X7)', async () => {
    await admin(api().post('/api/v1/agents')).send({ name: 'fix-three' }).expect(201);
    // Nest's ValidationPipe deletes "constructor" keys from request bodies, so
    // the restriction goes in by SQL, as another surface or an import could.
    await ds.query(
      `UPDATE agents SET allowed_labels = '{"constructor":["x"]}'::jsonb
       WHERE tenant_id = $1 AND name = 'fix-three'`,
      [TEST_TENANT_ID],
    );
    // The key carries no "constructor" label, so the C5 save rule has nothing
    // to refuse: an inherited Object.prototype.constructor must not count.
    await admin(api().patch('/api/v1/agents/fix-three'))
      .send({ labels: { team: 'a' } })
      .expect(200);
    expect(await agentRow('fix-three')).toEqual({
      labels: { team: 'a' },
      allowed_labels: { constructor: ['x'] },
    });
  });

  it('refuses a bad label name in bulk unset with a sentence (S2-X8)', async () => {
    const res = await admin(api().post('/api/v1/agent-labels/bulk'))
      .send({ agents: ['fix-three'], unset: ['Bad Name'] })
      .expect(400);
    expect(res.body.message).toEqual(['unset: The label name "Bad Name" contains a space.']);
  });

  it("stores the key's labels on an expired-key M004 row (S2-X9)", async () => {
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'fix-five', labels: { team: 'expired' } })
      .expect(201);
    const secret = created.body.apiKey as string;
    await ds.query(
      `UPDATE agent_api_keys SET expires_at = NOW() - interval '1 day'
       WHERE agent_id = (SELECT id FROM agents WHERE tenant_id = $1 AND name = 'fix-five')`,
      [TEST_TENANT_ID],
    );
    await api()
      .post('/v1/chat/completions')
      .set('Authorization', `Bearer ${secret}`)
      .send({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] })
      .expect(401);
    let rows: Array<{ labels: Record<string, string> }> = [];
    for (let i = 0; i < 50 && rows.length === 0; i++) {
      rows = await ds.query(
        `SELECT labels FROM requests WHERE tenant_id = $1 AND agent_name = 'fix-five'
         AND error_code = 'M004'`,
        [TEST_TENANT_ID],
      );
      if (rows.length === 0) await delay(50);
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].labels).toEqual({ team: 'expired' });
  });

  it('lists at most 100 values per name, newest first, with the total (S2-X10)', async () => {
    await ds.query(
      `INSERT INTO tenant_labels (tenant_id, name, value, first_seen_at, last_seen_at)
       SELECT $1, 'bulkticket', 't-' || g, NOW(), NOW() - (g || ' minutes')::interval
       FROM generate_series(1, 105) g`,
      [TEST_TENANT_ID],
    );
    const res = await admin(api().get('/api/v1/labels')).expect(200);
    const entry = res.body.find((e: { name: string }) => e.name === 'bulkticket');
    expect(entry.value_count).toBe(105);
    expect(entry.values).toHaveLength(100);
    expect(entry.values[0].value).toBe('t-1');
    expect(entry.values[99].value).toBe('t-100');
  });

  it('creates nothing when the key insert fails (S2-X11)', async () => {
    await ds.query(`
      CREATE OR REPLACE FUNCTION fail_key_insert() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'key insert refused for the test'; END $$ LANGUAGE plpgsql`);
    await ds.query(`
      CREATE TRIGGER fail_key_insert BEFORE INSERT ON agent_api_keys
      FOR EACH ROW EXECUTE FUNCTION fail_key_insert()`);
    try {
      await admin(api().post('/api/v1/agents'))
        .send({ name: 'fix-seven', labels: { atomic: 'yes' } })
        .expect(500);
    } finally {
      await ds.query(`DROP TRIGGER fail_key_insert ON agent_api_keys`);
      await ds.query(`DROP FUNCTION fail_key_insert()`);
    }
    const agents = await ds.query(`SELECT id FROM agents WHERE tenant_id = $1 AND name = $2`, [
      TEST_TENANT_ID,
      'fix-seven',
    ]);
    expect(agents).toHaveLength(0);
    const pairs = await ds.query(
      `SELECT 1 FROM tenant_labels WHERE tenant_id = $1 AND name = 'atomic'`,
      [TEST_TENANT_ID],
    );
    expect(pairs).toHaveLength(0);
  });

  it('refuses a control character at the edge of a value (S2-X12)', async () => {
    const res = await refusedRequest('a=%0Afoo').expect(400);
    expect(res.body.error.message).toContain('M301');
    expect(res.body.error.message).toContain('the value of "a" contains a control character');
    const patch = await admin(api().patch('/api/v1/agents/fix-three'))
      .send({ labels: { a: 'foo\n' } })
      .expect(400);
    expect(JSON.stringify(patch.body.message)).toContain(
      'The value of \\"a\\" contains a control character.',
    );
  });

  it('writes a new pair once when concurrent requests carry it (S2-X13)', async () => {
    const tenantLabels = app.get(TenantLabelsService);
    const upsert = jest.spyOn(tenantLabels, 'upsert');
    try {
      await Promise.all(Array.from({ length: 5 }, () => refusedRequest('burst=b-1')));
      const writes = upsert.mock.calls.filter(([, labels]) => labels.burst === 'b-1');
      expect(writes).toHaveLength(1);
    } finally {
      upsert.mockRestore();
    }
  });

  it.each(['constructor', 'prototype', '__proto__'])(
    'refuses the reserved name %s in the header with M301 (S2-X14)',
    async (name) => {
      const { res, row } = await sendAndFindRow(() =>
        refusedRequest(`team=a,${name}=x`).expect(400),
      );
      expect(res.body.error.message).toContain('M301');
      expect(res.body.error.message).toContain(`the label name "${name}" is reserved`);
      expect(row.error_code).toBe('M301');
    },
  );

  it.each(['constructor', 'prototype', '__proto__'])(
    'refuses the reserved name %s in bulk unset (S2-X14)',
    async (name) => {
      const bulk = await admin(api().post('/api/v1/agent-labels/bulk'))
        .send({ agents: ['fix-three'], unset: [name] })
        .expect(400);
      expect(bulk.body.message).toEqual([`unset: The label name "${name}" is reserved.`]);
    },
  );

  it('drops a reserved key from a PATCH body before validation, the LEAD-D9 exception (S2-X14)', async () => {
    // Nest's ValidationPipe deletes these keys from JSON objects before any
    // validator runs; LEAD-D9 accepts this one silent case.
    await admin(api().patch('/api/v1/agents/fix-three'))
      .send({ labels: { team: 'b', prototype: 'x' } })
      .expect(200);
    expect((await agentRow('fix-three')).labels).toEqual({ team: 'b' });
  });
});

describe('review fixes, round 3', () => {
  async function keyState(name: string): Promise<{
    name: string;
    labels: Record<string, string>;
    allowed_labels: Record<string, string[]>;
  } | null> {
    const [row] = await ds.query(
      `SELECT name, labels, allowed_labels FROM agents
       WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, name],
    );
    return row ?? null;
  }

  it.each([
    [{ labels: null }, 'labels: Labels must be an object of name: value pairs.'],
    [
      { allowed_labels: null },
      'allowed_labels: Allowed labels must be an object that maps a name to a list of values.',
    ],
    [
      { name: 'null-renamed', labels: null },
      'labels: Labels must be an object of name: value pairs.',
    ],
    [
      { name: 'null-renamed', allowed_labels: null },
      'allowed_labels: Allowed labels must be an object that maps a name to a list of values.',
    ],
  ])('answers 400 to %j and changes nothing (S2-X15)', async (body, message) => {
    if (!(await keyState('null-key'))) {
      await admin(api().post('/api/v1/agents'))
        .send({ name: 'null-key', labels: { team: 'kept' } })
        .expect(201);
    }
    const res = await admin(api().patch('/api/v1/agents/null-key')).send(body).expect(400);
    expect(res.body.message).toEqual([message]);
    expect(await keyState('null-key')).toEqual({
      name: 'null-key',
      labels: { team: 'kept' },
      allowed_labels: {},
    });
    expect(await keyState('null-renamed')).toBeNull();
  });

  it('answers 400 to null labels on create and on bulk (S2-X15)', async () => {
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'null-create', labels: null })
      .expect(400);
    expect(created.body.message).toEqual([
      'labels: Labels must be an object of name: value pairs.',
    ]);
    expect(await keyState('null-create')).toBeNull();
    const bulk = await admin(api().post('/api/v1/agent-labels/bulk'))
      .send({ agents: ['null-key'], set: null })
      .expect(400);
    expect(bulk.body.message).toEqual(['set: Labels must be an object of name: value pairs.']);
  });

  it('stores a header value trimmed, and a padded 100-character value beside other pairs (S2-X16)', async () => {
    const hundred = 'w'.repeat(100);
    const { row } = await sendAndFindRow(() =>
      refusedRequest(`pad=%20${hundred}%20,ticket=t-777,pad2=%20x%20`).expect(400),
    );
    expect(row.labels).toMatchObject({ pad: hundred, ticket: 't-777', pad2: 'x' });
    let names: Record<string, string[]> = {};
    for (let i = 0; i < 50; i++) {
      const res = await admin(api().get('/api/v1/labels')).expect(200);
      names = Object.fromEntries(
        (res.body as Array<{ name: string; values: Array<{ value: string }> }>).map((e) => [
          e.name,
          e.values.map((v) => v.value),
        ]),
      );
      if (names.pad && names.ticket?.includes('t-777') && names.pad2) break;
      await delay(50);
    }
    expect(names.pad).toEqual([hundred]);
    expect(names.ticket).toContain('t-777');
    expect(names.pad2).toEqual(['x']);
  });

  it('never deadlocks when PATCH and bulk write the same new pairs in different orders (S2-X17)', async () => {
    for (const name of ['dl-a', 'dl-b', 'dl-c']) {
      await admin(api().post('/api/v1/agents'))
        .send({ name, labels: { z: 'z' } })
        .expect(201);
    }
    const statuses: number[] = [];
    for (let round = 0; round < 20; round++) {
      const pairs: Array<[string, string]> = [
        [`dla${round}`, 'v'],
        [`dlb${round}`, 'v'],
        [`dlc${round}`, 'v'],
      ];
      const asc = Object.fromEntries(pairs);
      const desc = Object.fromEntries([...pairs].reverse());
      const mid = Object.fromEntries([pairs[1], pairs[2], pairs[0]]);
      const results = await Promise.all([
        admin(api().patch('/api/v1/agents/dl-a')).send({ labels: asc }),
        admin(api().post('/api/v1/agent-labels/bulk')).send({
          agents: ['dl-b'],
          set: desc,
          // Drop the previous round's pairs, so dl-b stays under 10 labels.
          unset: round === 0 ? ['z'] : [`dla${round - 1}`, `dlb${round - 1}`, `dlc${round - 1}`],
        }),
        admin(api().patch('/api/v1/agents/dl-c')).send({ labels: mid }),
      ]);
      statuses.push(...results.map((r) => r.status));
    }
    expect(statuses.filter((status) => status >= 500)).toEqual([]);
    expect(statuses.every((status) => status === 200 || status === 201)).toBe(true);
    const [{ count }] = await ds.query(
      `SELECT count(*)::int AS count FROM tenant_labels
       WHERE tenant_id = $1 AND name ~ '^dl[abc][0-9]+$'`,
      [TEST_TENANT_ID],
    );
    expect(count).toBe(60);
  }, 120_000);

  it('refuses the C1 control characters U+0080 to U+009F (S2-X18)', async () => {
    for (const encoded of ['%C2%80', '%C2%85', '%C2%9F']) {
      const { res, row } = await sendAndFindRow(() => refusedRequest(`a=x${encoded}y`).expect(400));
      expect(res.body.error.message).toContain('the value of "a" contains a control character');
      expect(row.error_code).toBe('M301');
    }
    const patch = await admin(api().patch('/api/v1/agents/null-key'))
      .send({ labels: { a: 'x\u0085y' } })
      .expect(400);
    expect(patch.body.message).toEqual(['labels: The value of "a" contains a control character.']);
  });
});
