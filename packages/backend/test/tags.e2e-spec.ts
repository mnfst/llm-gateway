/**
 * Tags end to end (Spec 01, sprint S2): key tags, the requests that carry
 * them, the bulk route and GET /tags, against a real database. A request
 * carries exactly its key's tags: no header adds or changes one.
 */
import { INestApplication } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY, TEST_TENANT_ID } from './helpers';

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
function refusedRequest(headers: Record<string, string> = {}): request.Test {
  const req = api().post('/v1/chat/completions').set('Authorization', `Bearer ${TEST_OTLP_KEY}`);
  for (const [name, value] of Object.entries(headers)) req.set(name, value);
  return req.send({});
}

interface RequestRow {
  id: string;
  tags: Record<string, string>;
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
      `SELECT id, tags, error_code, agent_name, status FROM requests WHERE tenant_id = $1`,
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

async function setKeyTags(name: string, tags: Record<string, string>): Promise<void> {
  await admin(api().patch(`/api/v1/agents/${name}`))
    .send({ tags })
    .expect(200);
}

describe('key tags on PATCH and POST /agents', () => {
  it('saves tags and returns them (S2-UT1)', async () => {
    const res = await admin(api().patch('/api/v1/agents/test-agent'))
      .send({ tags: { team: 'growth', user: 'demo', client: 'acme' } })
      .expect(200);
    expect(res.body.tags).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
    const detail = await admin(api().get('/api/v1/agents/test-agent')).expect(200);
    expect(detail.body.agent.tags).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
  });

  it('refuses invalid tags with a message that names the problem', async () => {
    const res = await admin(api().patch('/api/v1/agents/test-agent'))
      .send({ tags: { 'my project': 'x' } })
      .expect(400);
    expect(JSON.stringify(res.body.message)).toContain('contains a space');
  });

  it('creates a key at the 100-tag ceiling and refuses 101 or a name with a space (S2-UT10)', async () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'full-tags', tags: full })
      .expect(201);
    expect(created.body.agent.tags).toEqual(full);

    const over = await admin(api().post('/api/v1/agents'))
      .send({ name: 'over-tags', tags: { ...full, n100: 'v' } })
      .expect(400);
    expect(JSON.stringify(over.body.message)).toContain('at most 100 tags');

    const spaced = await admin(api().post('/api/v1/agents'))
      .send({ name: 'spaced-tags', tags: { 'my project': 'x' } })
      .expect(400);
    expect(JSON.stringify(spaced.body.message)).toContain('contains a space');
  });
});

describe('tags on proxied requests', () => {
  beforeAll(async () => {
    await setKeyTags('test-agent', { team: 'growth', user: 'demo', client: 'acme' });
  });

  it('copies the key tags onto the request and its attempt (S2-UT2)', async () => {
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
    expect(row.tags).toEqual(expected);
    let attempts: Array<{ tags: Record<string, string> }> = [];
    for (let i = 0; i < 50 && attempts.length === 0; i++) {
      attempts = await ds.query(`SELECT tags FROM agent_messages WHERE request_id = $1`, [row.id]);
      if (attempts.length === 0) await delay(50);
    }
    expect(attempts.length).toBeGreaterThan(0);
    for (const attempt of attempts) expect(attempt.tags).toEqual(expected);
  });

  it('ignores an x-manifest-tags header: the request carries its key tags only (S2-UT3)', async () => {
    const { res, row } = await sendAndFindRow(() =>
      refusedRequest({ 'x-manifest-tags': 'project=weflayr,user=bruno,Bad=%0A' }).expect(400),
    );
    expect(res.body.error.message).toContain('M300');
    expect(row.error_code).toBe('M300');
    expect(row.tags).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
  });

  it('applies changed tags and a rename to the next request, never to past rows (S2-UT6)', async () => {
    const { row: before } = await sendAndFindRow(() => refusedRequest());

    await setKeyTags('test-agent', { team: 'data' });
    expect((await sendAndFindRow(() => refusedRequest())).row.tags).toEqual({ team: 'data' });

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

    const [past] = await ds.query(`SELECT tags FROM requests WHERE id = $1`, [before.id]);
    expect(past.tags).toEqual({ team: 'growth', user: 'demo', client: 'acme' });
    await setKeyTags('test-agent', { team: 'growth', user: 'demo', client: 'acme' });
  });
});

describe('GET /api/v1/tags (S2-UT7)', () => {
  it('lists the key pairs, and keeps a pair the last key dropped once a request carried it', async () => {
    await setKeyTags('test-agent', {
      team: 'growth',
      user: 'demo',
      client: 'acme',
      ticket: 't-42',
    });
    // The request keeps the pair's history, so dropping it from the key keeps it listed.
    await sendAndFindRow(() => refusedRequest().expect(400));
    await setKeyTags('test-agent', { team: 'growth', user: 'demo', client: 'acme' });
    const res = await admin(api().get('/api/v1/tags')).expect(200);
    const names = res.body.map((entry: { name: string }) => entry.name);
    const ticket = res.body.find((entry: { name: string }) => entry.name === 'ticket');
    expect(names).toEqual(expect.arrayContaining(['team', 'user', 'client', 'ticket']));
    expect(ticket.values).toEqual([expect.objectContaining({ value: 't-42', key_count: 0 })]);
    const team = res.body.find((entry: { name: string }) => entry.name === 'team');
    expect(team.values).toEqual(
      expect.arrayContaining([expect.objectContaining({ value: 'growth', key_count: 1 })]),
    );
  });
});

describe('POST /api/v1/agent-tags/bulk (S2-UT8)', () => {
  beforeAll(async () => {
    await admin(api().post('/api/v1/agents')).send({ name: 'bulk-a' }).expect(201);
    await admin(api().post('/api/v1/agents')).send({ name: 'bulk-b' }).expect(201);
  });

  async function tagsOf(name: string): Promise<Record<string, string>> {
    const res = await admin(api().get(`/api/v1/agents/${name}`)).expect(200);
    return res.body.agent.tags;
  }

  it('sets a tag on both keys', async () => {
    const res = await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['bulk-a', 'bulk-b'], set: { project: 'x' } })
      .expect(201);
    expect(res.body).toEqual({ updated: 2, changed: 2 });
    expect(await tagsOf('bulk-a')).toEqual({ project: 'x' });
    expect(await tagsOf('bulk-b')).toEqual({ project: 'x' });
  });

  it('refuses the whole batch when one key would pass the 100-tag ceiling', async () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
    await setKeyTags('bulk-a', full);
    const res = await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['bulk-a', 'bulk-b'], set: { fresh: 'v' } })
      .expect(400);
    expect(res.body.message).toBe('Key "bulk-a" would hold 101 tags. A key holds at most 100.');
    expect(await tagsOf('bulk-a')).toEqual(full);
    expect(await tagsOf('bulk-b')).toEqual({ project: 'x' });
  });

  it('answers 404 for an unknown key and changes nothing', async () => {
    const res = await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['bulk-b', 'ghost'], unset: ['project'] })
      .expect(404);
    expect(res.body.message).toBe('Key "ghost" not found');
    expect(await tagsOf('bulk-b')).toEqual({ project: 'x' });
  });
});

describe('review fixes, round 2', () => {
  async function agentRow(
    name: string,
  ): Promise<{ tags: Record<string, string>; agent_platform: string | null }> {
    const [row] = await ds.query(
      `SELECT tags, agent_platform FROM agents
       WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, name],
    );
    return row;
  }

  it('refuses a bad tag before the rename, so the PATCH changes nothing (S2-X5)', async () => {
    await admin(api().post('/api/v1/agents')).send({ name: 'fix-one' }).expect(201);
    const res = await admin(api().patch('/api/v1/agents/fix-one'))
      .send({ name: 'fix-one-renamed', agent_category: 'app', tags: { Project: 'hack' } })
      .expect(400);
    expect(res.body.message).toEqual([
      'tags: The tag name "Project" has uppercase letters, use lowercase.',
    ]);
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
      const platform = i % 2 === 0 ? 'hermes' : 'codex';
      await Promise.all([
        admin(api().patch('/api/v1/agents/fix-two')).send({ agent_platform: platform }).expect(200),
        admin(api().post('/api/v1/agent-tags/bulk'))
          .send({ agents: ['fix-two'], set: { step: `s${i}` } })
          .expect(201),
      ]);
      const row = await agentRow('fix-two');
      expect(row.tags).toEqual({ step: `s${i}` });
      expect(row.agent_platform).toBe(platform);
    }
  });

  it('gives a key no tag for its platform (S2-X7)', async () => {
    await admin(api().post('/api/v1/agents'))
      .send({ name: 'fix-three', agent_platform: 'openclaw' })
      .expect(201);
    expect(await agentRow('fix-three')).toEqual({ tags: {}, agent_platform: 'openclaw' });
    await admin(api().patch('/api/v1/agents/fix-three'))
      .send({ agent_platform: 'hermes' })
      .expect(200);
    expect(await agentRow('fix-three')).toEqual({ tags: {}, agent_platform: 'hermes' });
  });

  it('refuses a bad tag name in bulk unset with a sentence (S2-X8)', async () => {
    const res = await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['fix-three'], unset: ['Bad Name'] })
      .expect(400);
    expect(res.body.message).toEqual(['unset: The tag name "Bad Name" contains a space.']);
  });

  it("stores the key's tags on an expired-key M004 row (S2-X9)", async () => {
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'fix-five', tags: { team: 'expired' } })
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
    let rows: Array<{ tags: Record<string, string> }> = [];
    for (let i = 0; i < 50 && rows.length === 0; i++) {
      rows = await ds.query(
        `SELECT tags FROM requests WHERE tenant_id = $1 AND agent_name = 'fix-five'
         AND error_code = 'M004'`,
        [TEST_TENANT_ID],
      );
      if (rows.length === 0) await delay(50);
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].tags).toEqual({ team: 'expired' });
  });

  it('lists at most 100 values per name, newest first, with the total (S2-X10)', async () => {
    await ds.query(
      `INSERT INTO tenant_tags (tenant_id, name, value, first_seen_at, last_seen_at)
       SELECT $1, 'bulkticket', 't-' || g, NOW(), NOW() - (g || ' minutes')::interval
       FROM generate_series(1, 105) g`,
      [TEST_TENANT_ID],
    );
    const res = await admin(api().get('/api/v1/tags')).expect(200);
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
        .send({ name: 'fix-seven', tags: { atomic: 'yes' } })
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
      `SELECT 1 FROM tenant_tags WHERE tenant_id = $1 AND name = 'atomic'`,
      [TEST_TENANT_ID],
    );
    expect(pairs).toHaveLength(0);
  });

  it('refuses a control character at the edge of a value (S2-X12)', async () => {
    const patch = await admin(api().patch('/api/v1/agents/fix-three'))
      .send({ tags: { a: 'foo\n' } })
      .expect(400);
    expect(JSON.stringify(patch.body.message)).toContain(
      'The value of \\"a\\" contains a control character.',
    );
  });

  it.each(['constructor', 'prototype', '__proto__'])(
    'refuses the reserved name %s in bulk unset (S2-X14)',
    async (name) => {
      const bulk = await admin(api().post('/api/v1/agent-tags/bulk'))
        .send({ agents: ['fix-three'], unset: [name] })
        .expect(400);
      expect(bulk.body.message).toEqual([`unset: The tag name "${name}" is reserved.`]);
    },
  );

  // Raw JSON: an object literal's __proto__ would set the prototype, not a key.
  const rawJson = (name: string, body: string) => body.replace('NAME', name);

  it.each(['constructor', 'prototype', '__proto__'])(
    'refuses the reserved name %s as a tag key on create, PATCH and bulk set',
    async (name) => {
      const before = (await agentRow('fix-three')).tags;
      const patch = await admin(api().patch('/api/v1/agents/fix-three'))
        .set('Content-Type', 'application/json')
        .send(rawJson(name, '{"tags":{"team":"b","NAME":"x"}}'))
        .expect(400);
      expect(patch.body.message).toEqual([`tags: The tag name "${name}" is reserved.`]);
      // Nothing changed: the refused PATCH no longer replaces the tags with {}.
      expect((await agentRow('fix-three')).tags).toEqual(before);

      const create = await admin(api().post('/api/v1/agents'))
        .set('Content-Type', 'application/json')
        .send(rawJson(name, '{"name":"fix-reserved","tags":{"NAME":"x"}}'))
        .expect(400);
      expect(create.body.message).toEqual([`tags: The tag name "${name}" is reserved.`]);

      const bulk = await admin(api().post('/api/v1/agent-tags/bulk'))
        .set('Content-Type', 'application/json')
        .send(rawJson(name, '{"agents":["fix-three"],"set":{"NAME":"x"}}'))
        .expect(400);
      expect(bulk.body.message).toEqual([`set: The tag name "${name}" is reserved.`]);
    },
  );
});

describe('review fixes, round 3', () => {
  async function keyState(name: string): Promise<{
    name: string;
    tags: Record<string, string>;
  } | null> {
    const [row] = await ds.query(
      `SELECT name, tags FROM agents
       WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, name],
    );
    return row ?? null;
  }

  it.each([
    [{ tags: null }, 'tags: Tags must be an object of name: value pairs.'],
    [{ name: 'null-renamed', tags: null }, 'tags: Tags must be an object of name: value pairs.'],
    [{ allowed_tags: { project: ['demo'] } }, 'property allowed_tags should not exist'],
  ])('answers 400 to %j and changes nothing (S2-X15)', async (body, message) => {
    if (!(await keyState('null-key'))) {
      await admin(api().post('/api/v1/agents'))
        .send({ name: 'null-key', tags: { team: 'kept' } })
        .expect(201);
    }
    const res = await admin(api().patch('/api/v1/agents/null-key')).send(body).expect(400);
    expect(res.body.message).toEqual([message]);
    expect(await keyState('null-key')).toEqual({ name: 'null-key', tags: { team: 'kept' } });
    expect(await keyState('null-renamed')).toBeNull();
  });

  it('answers 400 to null tags on create and on bulk (S2-X15)', async () => {
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'null-create', tags: null })
      .expect(400);
    expect(created.body.message).toEqual(['tags: Tags must be an object of name: value pairs.']);
    expect(await keyState('null-create')).toBeNull();
    const bulk = await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['null-key'], set: null })
      .expect(400);
    expect(bulk.body.message).toEqual(['set: Tags must be an object of name: value pairs.']);
  });

  it('stores a key value trimmed, and a padded 100-character value beside other pairs (S2-X16)', async () => {
    const hundred = 'w'.repeat(100);
    const created = await admin(api().post('/api/v1/agents'))
      .send({ name: 'pad-key', tags: { pad: ` ${hundred} `, ticket: 't-777', pad2: ' x ' } })
      .expect(201);
    expect(created.body.agent.tags).toEqual({ pad: hundred, ticket: 't-777', pad2: 'x' });
    const res = await admin(api().get('/api/v1/tags')).expect(200);
    const names: Record<string, string[]> = Object.fromEntries(
      (res.body as Array<{ name: string; values: Array<{ value: string }> }>).map((e) => [
        e.name,
        e.values.map((v) => v.value),
      ]),
    );
    expect(names.pad).toEqual([hundred]);
    expect(names.ticket).toContain('t-777');
    expect(names.pad2).toEqual(['x']);
  });

  it('never deadlocks when PATCH and bulk write the same new pairs in different orders (S2-X17)', async () => {
    for (const name of ['dl-a', 'dl-b', 'dl-c']) {
      await admin(api().post('/api/v1/agents'))
        .send({ name, tags: { z: 'z' } })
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
        admin(api().patch('/api/v1/agents/dl-a')).send({ tags: asc }),
        admin(api().post('/api/v1/agent-tags/bulk')).send({
          agents: ['dl-b'],
          set: desc,
          // Drop the previous round's pairs, so dl-b keeps three tags.
          unset: round === 0 ? ['z'] : [`dla${round - 1}`, `dlb${round - 1}`, `dlc${round - 1}`],
        }),
        admin(api().patch('/api/v1/agents/dl-c')).send({ tags: mid }),
      ]);
      statuses.push(...results.map((r) => r.status));
    }
    expect(statuses.filter((status) => status >= 500)).toEqual([]);
    expect(statuses.every((status) => status === 200 || status === 201)).toBe(true);
    // Every round's pairs were remembered; the ones a later round dropped from
    // all three keys, never carried by a request, are forgotten again.
    const rows: Array<{ name: string }> = await ds.query(
      `SELECT name FROM tenant_tags
       WHERE tenant_id = $1 AND name ~ '^dl[abc][0-9]+$' ORDER BY name`,
      [TEST_TENANT_ID],
    );
    expect(rows.map((row) => row.name)).toEqual(['dla19', 'dlb19', 'dlc19']);
  }, 120_000);

  it('refuses the C1 control characters U+0080 to U+009F and a lone surrogate (S2-X18)', async () => {
    for (const value of ['x\u0080y', 'x\u0085y', 'x\u009fy']) {
      const patch = await admin(api().patch('/api/v1/agents/null-key'))
        .send({ tags: { a: value } })
        .expect(400);
      expect(patch.body.message).toEqual(['tags: The value of "a" contains a control character.']);
    }
    const surrogate = await admin(api().patch('/api/v1/agents/null-key'))
      .set('Content-Type', 'application/json')
      .send('{"tags":{"a":"x\\ud800y"}}')
      .expect(400);
    expect(surrogate.body.message).toEqual([
      'tags: The value of "a" contains an invalid character.',
    ]);
  });
});
