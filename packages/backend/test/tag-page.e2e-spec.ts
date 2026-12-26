/**
 * The tag page (Spec 01, sprint S5), against a real database:
 * GET /api/v1/tags/:name/:value lists the keys that carry a pair and when it
 * was seen, answers 404 for a pair never used, and reads a value that travels
 * percent-encoded in the URL exactly as stored. Only keys carry tags: a request
 * header never creates a pair.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY, TEST_TENANT_ID } from './helpers';

jest.setTimeout(30_000);

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const pagePath = (tagName: string, tagValue: string) =>
  `/api/v1/tags/${encodeURIComponent(tagName)}/${encodeURIComponent(tagValue)}`;
const getPage = (tagName: string, tagValue: string) =>
  api().get(pagePath(tagName, tagValue)).set('x-api-key', TEST_API_KEY);

/** Values that must survive the trip through a URL path and a query string. */
const AWKWARD_VALUES = ['with space', 'path/to/x', '100%', 'équipe-日本', 'a+b', 'a&b?c#d'];

async function createKey(name: string, tags: Record<string, string>): Promise<string> {
  await api()
    .post('/api/v1/agents')
    .set('x-api-key', TEST_API_KEY)
    .send({ name, tags })
    .expect(201);
  const [{ id }] = (await ds.query(
    `SELECT id FROM agents WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
    [TEST_TENANT_ID, name],
  )) as Array<{ id: string }>;
  return id;
}

/** A request row with one attempt, carrying `tags`, written straight to the tables. */
async function insertRequest(
  tenantId: string,
  agentId: string,
  agentName: string,
  tags: Record<string, string>,
): Promise<void> {
  const requestId = uuid();
  const timestamp = new Date(Date.now() - 10 * 60_000)
    .toISOString()
    .replace('T', ' ')
    .replace('Z', '')
    .slice(0, 19);
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, timestamp, status, requested_model, agent_name, user_id, tags)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', $5, 'test-user-001', $6::jsonb)`,
    [requestId, tenantId, agentId, timestamp, agentName, JSON.stringify(tags)],
  );
  await ds.query(
    `INSERT INTO agent_messages (id, request_id, tenant_id, agent_id, timestamp, status, model, provider,
       auth_type, input_tokens, output_tokens, cost_usd, agent_name, user_id, tags)
     VALUES ($1, $2, $3, $4, $5, 'ok', 'gpt-4o', 'openai', 'api_key', 120, 30, 0.0042, $6, 'test-user-001', $7::jsonb)`,
    [uuid(), requestId, tenantId, agentId, timestamp, agentName, JSON.stringify(tags)],
  );
}

let pageKeyId: string;

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  pageKeyId = await createKey('page-alpha', { project: 'weflayr', team: 'web' });
  await createKey('page-beta', { project: 'weflayr' });
  await createKey('page-gamma', { project: 'other' });
});

afterAll(async () => {
  await app.close();
});

describe('GET /api/v1/tags/:name/:value', () => {
  it('lists every live key that carries the pair, sorted by name, with its tags', async () => {
    const res = await getPage('project', 'weflayr').expect(200);
    expect(res.body).toMatchObject({ name: 'project', value: 'weflayr', key_count: 2 });
    expect(res.body.keys).toEqual([
      {
        agent_name: 'page-alpha',
        display_name: 'page-alpha',
        tags: { project: 'weflayr', team: 'web' },
      },
      { agent_name: 'page-beta', display_name: 'page-beta', tags: { project: 'weflayr' } },
    ]);
    expect(typeof res.body.first_seen_at).toBe('string');
    expect(typeof res.body.last_seen_at).toBe('string');
  });

  it('leaves out a deleted key', async () => {
    const doomedId = await createKey('page-doomed', { project: 'doomed' });
    // A request carried the pair, so its page outlives the key.
    await insertRequest(TEST_TENANT_ID, doomedId, 'page-doomed', { project: 'doomed' });
    await getPage('project', 'doomed').expect(200);
    await api().delete('/api/v1/agents/page-doomed').set('x-api-key', TEST_API_KEY).expect(200);
    const res = await getPage('project', 'doomed').expect(200);
    expect(res.body).toMatchObject({ key_count: 0, keys: [] });
  });

  it('reads a value sent with edge spaces as the trimmed value keys store', async () => {
    const res = await getPage('project', '  weflayr ').expect(200);
    expect(res.body).toMatchObject({ name: 'project', value: 'weflayr', key_count: 2 });
  });

  it('answers 404 with the page sentence for a pair never used', async () => {
    const res = await getPage('project', 'does-not-exist').expect(404);
    expect(res.body.message).toBe('No request or key uses project: does-not-exist yet.');
  });

  it('exists as soon as a key carries the pair, and is forgotten once no key, request or limit uses it', async () => {
    await createKey('page-first', {});
    await getPage('project', 'not-yet-used').expect(404);
    const patch = (tags: Record<string, string>) =>
      api()
        .patch('/api/v1/agents/page-first')
        .set('x-api-key', TEST_API_KEY)
        .send({ tags })
        .expect(200);
    await patch({ project: 'not-yet-used' });
    const carried = await getPage('project', 'not-yet-used').expect(200);
    expect(carried.body).toMatchObject({ key_count: 1 });
    await patch({});
    await getPage('project', 'not-yet-used').expect(404);
  });

  it('answers 400 with a sentence for a malformed name or value', async () => {
    const upper = await getPage('Project', 'x').expect(400);
    expect(upper.body.message).toBe('The tag name "Project" has uppercase letters, use lowercase.');
    const long = await getPage('project', 'v'.repeat(101)).expect(400);
    expect(long.body.message).toBe('The value of "project" is longer than 100 characters.');
    const comma = await getPage('project', 'a,b').expect(400);
    expect(comma.body.message).toBe('The value of "project" contains a comma.');
    // The platform filter key is no tag name, so it has no page.
    const platform = await getPage('@platform', 'openclaw').expect(400);
    expect(platform.body.message).toContain('The tag name "@platform" can only use');
  });

  it('creates no page for a pair a request sends in a header: only key tags count', async () => {
    await api()
      .post('/v1/chat/completions')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .set('x-manifest-tags', 'ticket=t-99')
      .send({})
      .expect(400);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await getPage('ticket', 't-99').expect(404);
  });

  it('finds a pair only requests carry when tenant_tags has no row for it', async () => {
    await insertRequest(TEST_TENANT_ID, pageKeyId, 'page-alpha', { orphan: 'only-in-requests' });
    const res = await getPage('orphan', 'only-in-requests').expect(200);
    expect(res.body).toMatchObject({ key_count: 0, keys: [] });
    expect(res.body.first_seen_at).not.toBeNull();
  });

  it("never shows another tenant's pair", async () => {
    const foreignTenant = `tag-page-foreign-${uuid()}`;
    await ds.query(
      `INSERT INTO tenants (id, name, owner_user_id) VALUES ($1, 'Foreign', 'tag-page-foreign-user')`,
      [foreignTenant],
    );
    await ds.query(
      `INSERT INTO tenant_tags (tenant_id, name, value) VALUES ($1, 'secret', 'foreign')`,
      [foreignTenant],
    );
    await insertRequest(foreignTenant, uuid(), 'foreign-key', { secret: 'foreign' });
    await getPage('secret', 'foreign').expect(404);
  });

  describe('a value that needs encoding round-trips through the path and the filters', () => {
    it.each(AWKWARD_VALUES)('%s', async (awkward) => {
      await insertRequest(TEST_TENANT_ID, pageKeyId, 'page-alpha', { odd: awkward });
      const res = await getPage('odd', awkward).expect(200);
      expect(res.body.value).toBe(awkward);

      const query = new URLSearchParams({ range: '24h', [`tag.odd`]: awkward }).toString();
      const overview = await api()
        .get(`/api/v1/overview?${query}`)
        .set('x-api-key', TEST_API_KEY)
        .expect(200);
      expect(overview.body.summary.messages.value).toBe(1);
      const messages = await api()
        .get(`/api/v1/messages?${query}`)
        .set('x-api-key', TEST_API_KEY)
        .expect(200);
      expect(messages.body.items).toHaveLength(1);
      expect(messages.body.items[0].tags).toEqual({ odd: awkward });
    });
  });
});
