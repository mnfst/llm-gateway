/**
 * The label page (Spec 01, sprint S5), against a real database:
 * GET /api/v1/labels/:name/:value lists the keys that carry a pair and when it
 * was seen, answers 404 for a pair never used, and reads a value that travels
 * percent-encoded in the URL exactly as stored.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY, TEST_TENANT_ID } from './helpers';
import { TenantLabelsService } from '../src/labels/tenant-labels.service';

jest.setTimeout(30_000);

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const pagePath = (labelName: string, labelValue: string) =>
  `/api/v1/labels/${encodeURIComponent(labelName)}/${encodeURIComponent(labelValue)}`;
const getPage = (labelName: string, labelValue: string) =>
  api().get(pagePath(labelName, labelValue)).set('x-api-key', TEST_API_KEY);

/** Values that must survive the trip through a URL path and a query string. */
const AWKWARD_VALUES = ['a,b', 'with space', 'path/to/x', '100%', 'équipe-日本', 'a=b', 'a+b'];

async function createKey(name: string, labels: Record<string, string>): Promise<string> {
  await api()
    .post('/api/v1/agents')
    .set('x-api-key', TEST_API_KEY)
    .send({ name, labels })
    .expect(201);
  const [{ id }] = (await ds.query(
    `SELECT id FROM agents WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
    [TEST_TENANT_ID, name],
  )) as Array<{ id: string }>;
  return id;
}

/** A request row with one attempt, carrying `labels`, written straight to the tables. */
async function insertRequest(
  tenantId: string,
  agentId: string,
  agentName: string,
  labels: Record<string, string>,
): Promise<void> {
  const requestId = uuid();
  const timestamp = new Date(Date.now() - 10 * 60_000)
    .toISOString()
    .replace('T', ' ')
    .replace('Z', '')
    .slice(0, 19);
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, timestamp, status, requested_model, agent_name, user_id, labels)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', $5, 'test-user-001', $6::jsonb)`,
    [requestId, tenantId, agentId, timestamp, agentName, JSON.stringify(labels)],
  );
  await ds.query(
    `INSERT INTO agent_messages (id, request_id, tenant_id, agent_id, timestamp, status, model, provider,
       auth_type, input_tokens, output_tokens, cost_usd, agent_name, user_id, labels)
     VALUES ($1, $2, $3, $4, $5, 'ok', 'gpt-4o', 'openai', 'api_key', 120, 30, 0.0042, $6, 'test-user-001', $7::jsonb)`,
    [uuid(), requestId, tenantId, agentId, timestamp, agentName, JSON.stringify(labels)],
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

describe('GET /api/v1/labels/:name/:value', () => {
  it('lists every live key that carries the pair, sorted by name, with its labels', async () => {
    const res = await getPage('project', 'weflayr').expect(200);
    expect(res.body).toMatchObject({ name: 'project', value: 'weflayr', key_count: 2 });
    expect(res.body.keys).toEqual([
      {
        agent_name: 'page-alpha',
        display_name: 'page-alpha',
        labels: { project: 'weflayr', team: 'web' },
      },
      { agent_name: 'page-beta', display_name: 'page-beta', labels: { project: 'weflayr' } },
    ]);
    expect(typeof res.body.first_seen_at).toBe('string');
    expect(typeof res.body.last_seen_at).toBe('string');
  });

  it('leaves out a deleted key', async () => {
    await createKey('page-doomed', { project: 'doomed' });
    await getPage('project', 'doomed').expect(200);
    await api().delete('/api/v1/agents/page-doomed').set('x-api-key', TEST_API_KEY).expect(200);
    const res = await getPage('project', 'doomed').expect(200);
    expect(res.body).toMatchObject({ key_count: 0, keys: [], header_only: false });
  });

  it('answers 404 with the page sentence for a pair never used', async () => {
    const res = await getPage('project', 'does-not-exist').expect(404);
    expect(res.body.message).toBe('No request or key uses project: does-not-exist yet.');
  });

  it('answers 400 with a sentence for a malformed name or value', async () => {
    const upper = await getPage('Project', 'x').expect(400);
    expect(upper.body.message).toBe(
      'The label name "Project" has uppercase letters, use lowercase.',
    );
    const long = await getPage('project', 'v'.repeat(101)).expect(400);
    expect(long.body.message).toBe('The value of "project" is longer than 100 characters.');
  });

  it('exists as soon as one request carries the pair in its header, with no key', async () => {
    await api()
      .post('/v1/chat/completions')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .set('x-manifest-labels', 'ticket=t-99')
      .send({})
      .expect(400);
    let res: request.Response | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
      res = await getPage('ticket', 't-99');
      if (res.status === 200) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(res!.status).toBe(200);
    expect(res!.body).toMatchObject({
      name: 'ticket',
      value: 't-99',
      key_count: 0,
      keys: [],
      header_only: true,
    });
  });

  describe('claims a header source only when no key ever carried the pair (LEAD-D23)', () => {
    async function headerPairRecorded(labelName: string, labelValue: string): Promise<void> {
      const tenantLabels = app.get(TenantLabelsService);
      tenantLabels.touch(TEST_TENANT_ID, { [labelName]: labelValue });
      for (let attempt = 0; attempt < 20; attempt++) {
        const rows = (await ds.query(
          `SELECT 1 FROM tenant_labels WHERE tenant_id = $1 AND name = $2 AND value = $3`,
          [TEST_TENANT_ID, labelName, labelValue],
        )) as unknown[];
        if (rows.length > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('the header pair was never recorded');
    }

    it('a value only a deleted key carried, whose requests carry it', async () => {
      const id = await createKey('page-gone', { ticket: 't-gone' });
      await insertRequest(TEST_TENANT_ID, id, 'page-gone', { ticket: 't-gone' });
      await api().delete('/api/v1/agents/page-gone').set('x-api-key', TEST_API_KEY).expect(200);
      // A later request header with the same pair changes nothing.
      await headerPairRecorded('ticket', 't-gone');
      const res = await getPage('ticket', 't-gone').expect(200);
      expect(res.body).toMatchObject({ key_count: 0, keys: [], header_only: false });
    });

    it('a header pair a key later carried, then lost', async () => {
      await headerPairRecorded('ticket', 't-edit');
      expect((await getPage('ticket', 't-edit').expect(200)).body.header_only).toBe(true);
      // Within the hour of the header write, the key write still marks the pair.
      await createKey('page-edited', { ticket: 't-edit' });
      await api()
        .patch('/api/v1/agents/page-edited')
        .set('x-api-key', TEST_API_KEY)
        .send({ labels: {} })
        .expect(200);
      const res = await getPage('ticket', 't-edit').expect(200);
      expect(res.body).toMatchObject({ key_count: 0, keys: [], header_only: false });
    });

    it('a pair recorded before key_carried existed', async () => {
      await ds.query(
        `INSERT INTO tenant_labels (tenant_id, name, value, key_carried) VALUES ($1, 'ticket', 't-old', NULL)`,
        [TEST_TENANT_ID],
      );
      await headerPairRecorded('ticket', 't-old');
      const res = await getPage('ticket', 't-old').expect(200);
      expect(res.body.header_only).toBe(false);
    });
  });

  it('finds a pair only requests carry when tenant_labels has no row for it', async () => {
    await insertRequest(TEST_TENANT_ID, pageKeyId, 'page-alpha', { orphan: 'only-in-requests' });
    const res = await getPage('orphan', 'only-in-requests').expect(200);
    expect(res.body).toMatchObject({ key_count: 0, keys: [], header_only: false });
    expect(res.body.first_seen_at).not.toBeNull();
  });

  it("never shows another tenant's pair", async () => {
    const foreignTenant = `label-page-foreign-${uuid()}`;
    await ds.query(
      `INSERT INTO tenants (id, name, owner_user_id) VALUES ($1, 'Foreign', 'label-page-foreign-user')`,
      [foreignTenant],
    );
    await ds.query(
      `INSERT INTO tenant_labels (tenant_id, name, value) VALUES ($1, 'secret', 'foreign')`,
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

      const query = new URLSearchParams({ range: '24h', [`label.odd`]: awkward }).toString();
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
      expect(messages.body.items[0].labels).toEqual({ odd: awkward });
    });
  });
});
