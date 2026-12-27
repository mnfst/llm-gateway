/**
 * Tag management end to end, against a real database: tags added or removed
 * without replacing the map (set_tags / unset_tags), tag pairs forgotten once
 * nothing uses them, one spelling per value, and a tag limit that keeps its
 * pair reachable.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { TenantTagsService } from '../src/tags/tenant-tags.service';

jest.setTimeout(60_000);

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const admin = (test: request.Test) => test.set('x-api-key', TEST_API_KEY);

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
});

afterAll(async () => {
  jest.restoreAllMocks();
  await app.close();
});

async function createKey(name: string, tags: Record<string, string> = {}): Promise<void> {
  await admin(api().post('/api/v1/agents')).send({ name, tags }).expect(201);
}

function patchKey(name: string, body: Record<string, unknown>): request.Test {
  return admin(api().patch(`/api/v1/agents/${name}`)).send(body);
}

async function keyTags(name: string): Promise<Record<string, string>> {
  const res = await admin(api().get(`/api/v1/agents/${name}`)).expect(200);
  return res.body.agent.tags;
}

/** The values GET /api/v1/tags lists for one name, or [] when the name is not listed. */
async function listedValues(name: string): Promise<string[]> {
  const res = await admin(api().get('/api/v1/tags')).expect(200);
  const entry = (res.body as Array<{ name: string; values: Array<{ value: string }> }>).find(
    (summary) => summary.name === name,
  );
  return entry ? entry.values.map((v) => v.value).sort() : [];
}

/** One past request of the key that carried `tags`. */
async function pastRequest(keyName: string, tags: Record<string, string>): Promise<void> {
  const [agent] = await ds.query(`SELECT id FROM agents WHERE tenant_id = $1 AND name = $2`, [
    TEST_TENANT_ID,
    keyName,
  ]);
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, agent_name, timestamp, status, tags)
     VALUES ($1, $2, $3, $4, $5, 'ok', $6::jsonb)`,
    [
      randomUUID(),
      TEST_TENANT_ID,
      agent.id,
      keyName,
      toLocalSqlTimestamp(new Date(Date.now() - 60_000)),
      JSON.stringify(tags),
    ],
  );
}

describe('PATCH /agents/:name with set_tags / unset_tags (WP1.1)', () => {
  it('adds and removes tags without replacing the others, and answers tags_changed', async () => {
    await createKey('delta-a', { team: 'growth', env: 'prod' });
    const res = await patchKey('delta-a', {
      set_tags: { project: ' web ' },
      unset_tags: ['env'],
    }).expect(200);
    expect(res.body).toEqual({ tags: { team: 'growth', project: 'web' }, tags_changed: true });
    const same = await patchKey('delta-a', { set_tags: { team: 'growth' } }).expect(200);
    expect(same.body.tags_changed).toBe(false);
  });

  it('keeps every tag of 20 concurrent writers, half of them also changing the platform', async () => {
    await createKey('delta-race');
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        patchKey('delta-race', {
          set_tags: { [`n${i}`]: `v${i}` },
          ...(i % 2 === 0 ? { agent_platform: i % 4 === 0 ? 'openclaw' : 'hermes' } : {}),
        }).expect(200),
      ),
    );
    expect(Object.keys(await keyTags('delta-race'))).toHaveLength(20);
  });

  it.each([
    [{ tags: { a: 'b' }, set_tags: { c: 'd' } }, 'not both'],
    [{ tags: { a: 'b' }, unset_tags: ['a'] }, 'not both'],
    [{ set_tags: { constructor: 'x' } }, 'set_tags: The tag name "constructor" is reserved.'],
    [{ unset_tags: ['Team'] }, 'has uppercase letters'],
    [{ set_tags: null }, 'set_tags'],
    [{ set_tags: { a: 'web​site' } }, 'contains an invisible character'],
    [{ set_tags: { a: '..' } }, 'cannot be "." or ".."'],
  ])('refuses %j with a 400 and changes nothing', async (body, message) => {
    const name = `delta-bad-${randomUUID().slice(0, 8)}`;
    await createKey(name, { a: 'kept' });
    const res = await patchKey(name, body).expect(400);
    // Compare JSON to JSON: stringify the expected text too, so its quotes are
    // escaped exactly as in the body.
    expect(JSON.stringify(res.body.message)).toContain(JSON.stringify(message).slice(1, -1));
    expect(await keyTags(name)).toEqual({ a: 'kept' });
  });

  it('refuses set_tags that would pass the 100-tag ceiling', async () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
    await createKey('delta-full', full);
    const res = await patchKey('delta-full', { set_tags: { extra: 'v' } }).expect(400);
    expect(res.body.message).toBe('Key "delta-full" would hold 101 tags. A key holds at most 100.');
  });

  it('answers 404 with the word "key" for an unknown key', async () => {
    const res = await patchKey('ghost-key', { set_tags: { a: 'b' } }).expect(404);
    expect(res.body.message).toBe('Key "ghost-key" not found');
  });
});

describe('tenant_tags forgets the pairs nothing uses (WP1.2)', () => {
  it('forgets a typo fixed at once: not listed, and its page is a 404', async () => {
    await createKey('typo-key');
    await patchKey('typo-key', { set_tags: { projct: 'websit' } }).expect(200);
    expect(await listedValues('projct')).toEqual(['websit']);
    await patchKey('typo-key', { unset_tags: ['projct'] }).expect(200);
    expect(await listedValues('projct')).toEqual([]);
    await admin(api().get('/api/v1/tags/projct/websit')).expect(404);
  });

  it('forgets a value replaced by a fix, through tags and bulk alike', async () => {
    await createKey('typo-bulk', { team: 'grwoth' });
    await patchKey('typo-bulk', { tags: { team: 'growth' } }).expect(200);
    await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['typo-bulk'], set: { stage: 'beta' } })
      .expect(201);
    await admin(api().post('/api/v1/agent-tags/bulk'))
      .send({ agents: ['typo-bulk'], unset: ['stage'] })
      .expect(201);
    expect(await listedValues('team')).not.toContain('grwoth');
    expect(await listedValues('stage')).toEqual([]);
  });

  it('keeps a pair a request carried after the key drops it', async () => {
    await createKey('history-key', { sprint: 's1' });
    await pastRequest('history-key', { sprint: 's1' });
    await patchKey('history-key', { unset_tags: ['sprint'] }).expect(200);
    expect(await listedValues('sprint')).toEqual(['s1']);
    const page = await admin(api().get('/api/v1/tags/sprint/s1')).expect(200);
    expect(page.body.key_count).toBe(0);
  });

  it('keeps a pair another key still carries', async () => {
    await createKey('shared-a', { squad: 'blue' });
    await createKey('shared-b', { squad: 'blue' });
    await patchKey('shared-a', { unset_tags: ['squad'] }).expect(200);
    expect(await listedValues('squad')).toEqual(['blue']);
  });

  it('keeps a pair a tag limit targets', async () => {
    await createKey('limited-key', { budget: 'q1' });
    await admin(api().post('/api/v1/notifications'))
      .send({
        tag_name: 'budget',
        tag_value: 'q1',
        metric_type: 'cost',
        threshold: 5,
        period: 'month',
        action: 'notify',
      })
      .expect(201);
    await patchKey('limited-key', { unset_tags: ['budget'] }).expect(200);
    expect(await listedValues('budget')).toEqual(['q1']);
  });

  it('forgets the never-used pairs of a deleted key', async () => {
    await createKey('doomed-key', { doomed: 'yes' });
    expect(await listedValues('doomed')).toEqual(['yes']);
    await admin(api().delete('/api/v1/agents/doomed-key')).expect(200);
    expect(await listedValues('doomed')).toEqual([]);
  });

  it('still answers 200 when the cleanup fails: the write already succeeded', async () => {
    await createKey('cleanup-fails', { flaky: 'a' });
    const spy = jest
      .spyOn(app.get(TenantTagsService), 'forgetUnused')
      .mockRejectedValueOnce(new Error('statement timeout'));
    const res = await patchKey('cleanup-fails', { set_tags: { flaky: 'b' } }).expect(200);
    expect(res.body.tags).toEqual({ flaky: 'b' });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    expect(await listedValues('flaky')).toEqual(['a', 'b']);
  });
});

describe('tag values: one spelling per value (WP1.3)', () => {
  it('lists the two spellings of Zürich as one value', async () => {
    await createKey('city-nfc', { city: 'Zürich' });
    await createKey('city-nfd', { city: 'Zürich' });
    await patchKey('city-nfd', { set_tags: { site: 'hello world' } }).expect(200);
    expect(await listedValues('city')).toEqual(['Zürich']);
    expect(await keyTags('city-nfd')).toEqual({ city: 'Zürich', site: 'hello world' });
    const page = await admin(api().get(`/api/v1/tags/city/${encodeURIComponent('Zürich')}`)).expect(
      200,
    );
    expect(page.body.key_count).toBe(2);
  });
});

describe('a tag limit keeps its pair reachable (WP1.4)', () => {
  it('answers the page of a pair only a limit uses, and forgets it with the limit', async () => {
    const created = await admin(api().post('/api/v1/notifications'))
      .send({
        tag_name: 'campaign',
        tag_value: 'launch',
        metric_type: 'tokens',
        threshold: 1000,
        period: 'day',
        action: 'block',
      })
      .expect(201);
    const page = await admin(api().get('/api/v1/tags/campaign/launch')).expect(200);
    expect(page.body.key_count).toBe(0);
    await admin(api().delete(`/api/v1/notifications/${created.body.id}`)).expect(200);
    await admin(api().get('/api/v1/tags/campaign/launch')).expect(404);
  });
});
