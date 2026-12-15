/**
 * Limits per label and restricted keys end to end (Spec 01, sprint S6, S6-M2):
 * the three budget cases of the spec, a key without limits blocked by a label
 * limit, and a rename that leaves label rules alone, against a real database.
 */
import { INestApplication } from '@nestjs/common';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { NotificationLogService } from '../src/notifications/services/notification-log.service';

jest.setTimeout(30_000);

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

/** Keys created by this file, each with its proxy secret. */
const secrets = new Map<string, string>();

async function createKey(
  name: string,
  labels: Record<string, string> = {},
  allowed?: Record<string, string[]>,
): Promise<void> {
  const created = await admin(api().post('/api/v1/agents')).send({ name, labels }).expect(201);
  secrets.set(name, created.body.apiKey as string);
  if (allowed) {
    await admin(api().patch(`/api/v1/agents/${name}`))
      .send({ allowed_labels: allowed })
      .expect(200);
  }
}

async function createLimit(target: Record<string, string>, threshold = 20): Promise<string> {
  const res = await admin(api().post('/api/v1/notifications'))
    .send({ ...target, metric_type: 'cost', threshold, period: 'month', action: 'block' })
    .expect(201);
  return res.body.id as string;
}

/** One past Provider Attempt of `keyName` that cost `cost` and carried `labels`. */
async function spend(keyName: string, cost: number, labels: Record<string, string>) {
  const [agent] = await ds.query(`SELECT id FROM agents WHERE tenant_id = $1 AND name = $2`, [
    TEST_TENANT_ID,
    keyName,
  ]);
  await ds.query(
    `INSERT INTO agent_messages (id, tenant_id, agent_id, timestamp, status, model, provider,
       input_tokens, output_tokens, cost_usd, agent_name, user_id, labels)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', 'openai', 10, 5, $5, $6, 'test-user-001', $7::jsonb)`,
    [
      randomUUID(),
      TEST_TENANT_ID,
      agent.id,
      toLocalSqlTimestamp(new Date(Date.now() - 60_000)),
      cost,
      keyName,
      JSON.stringify(labels),
    ],
  );
}

interface ProxyAnswer {
  status: number;
  text: string;
  /** error_code of the one requests row the call created, once it settled. */
  errorCode: string | null;
}

async function requestIds(keyName: string): Promise<Set<string>> {
  const rows: Array<{ id: string }> = await ds.query(
    `SELECT r.id FROM requests r JOIN agents a ON a.id = r.agent_id
     WHERE r.tenant_id = $1 AND a.name = $2`,
    [TEST_TENANT_ID, keyName],
  );
  return new Set(rows.map((r) => r.id));
}

/**
 * Sends one proxy request with a key's secret, and returns what the caller saw
 * and the error code of the row it created (the one id absent before the call).
 */
async function send(keyName: string, labelsHeader?: string): Promise<ProxyAnswer> {
  const before = await requestIds(keyName);
  const req = api()
    .post('/v1/chat/completions')
    .set('Authorization', `Bearer ${secrets.get(keyName)}`);
  if (labelsHeader !== undefined) req.set('x-manifest-labels', labelsHeader);
  const res = await req.send({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] });
  for (let i = 0; i < 200; i++) {
    const rows: Array<{ id: string; error_code: string | null; status: string }> = await ds.query(
      `SELECT r.id, r.error_code, r.status FROM requests r JOIN agents a ON a.id = r.agent_id
         WHERE r.tenant_id = $1 AND a.name = $2`,
      [TEST_TENANT_ID, keyName],
    );
    const created = rows.filter((r) => !before.has(r.id));
    if (created.length === 1 && created[0].status !== 'pending') {
      return {
        status: res.status,
        text: JSON.stringify(res.body),
        errorCode: created[0].error_code,
      };
    }
    await delay(50);
  }
  throw new Error(`No settled request row for ${keyName}`);
}

const blocked = (answer: ProxyAnswer) => answer.text.includes('Manifest M200');
const refused = (answer: ProxyAnswer) => answer.text.includes('Manifest M205');

afterEach(async () => {
  // Each case starts with no rule and no spend.
  await ds.query(`DELETE FROM notification_logs`);
  await ds.query(`DELETE FROM notification_rules WHERE tenant_id = $1`, [TEST_TENANT_ID]);
  await ds.query(`DELETE FROM agent_messages WHERE tenant_id = $1 AND agent_name LIKE 's6-%'`, [
    TEST_TENANT_ID,
  ]);
});

describe('S6-M2 case 1: a key restricted to its own label, with a label limit', () => {
  it('counts, blocks at $20 naming project: demo, refuses project=other with M205', async () => {
    await createKey('s6-a', { project: 'demo' }, { project: ['demo'] });
    await createLimit({ label_name: 'project', label_value: 'demo' });

    await spend('s6-a', 15, { project: 'demo' });
    const counting = await send('s6-a');
    expect(blocked(counting)).toBe(false);
    expect(refused(counting)).toBe(false);

    await spend('s6-a', 6, { project: 'demo' });
    const atLimit = await send('s6-a');
    expect(atLimit.status).toBe(200);
    expect(atLimit.text).toContain(
      'Limit reached: $20.00 per month for project: demo. $21.00 used. Adjust it here: ',
    );
    expect(atLimit.text).toContain('/labels/project/demo See');
    expect(atLimit.errorCode).toBe('M200');

    const other = await send('s6-a', 'project=other');
    expect(other.status).toBe(403);
    expect(other.text).toContain(
      'This key only accepts project: demo. The request sent project: other.',
    );
    expect(other.errorCode).toBe('M205');
  });

  it('blocks key B, which has no limit, with the project: demo limit', async () => {
    await createKey('s6-b');
    await createLimit({ label_name: 'project', label_value: 'demo' });
    await spend('s6-a', 21, { project: 'demo' });

    const withoutLabel = await send('s6-b');
    expect(blocked(withoutLabel)).toBe(false);

    const withLabel = await send('s6-b', 'project=demo');
    expect(withLabel.text).toContain('Limit reached: $20.00 per month for project: demo.');
    expect(withLabel.errorCode).toBe('M200');
  });

  it('leaves the label rules unchanged when key A is renamed', async () => {
    const ruleId = await createLimit({ label_name: 'project', label_value: 'demo' });
    await admin(api().patch('/api/v1/agents/s6-a')).send({ name: 's6-a-renamed' }).expect(200);
    const [rule] = await ds.query(
      `SELECT target_type, agent_id, agent_name, label_name, label_value
       FROM notification_rules WHERE id = $1`,
      [ruleId],
    );
    expect(rule).toEqual({
      target_type: 'label',
      agent_id: null,
      agent_name: null,
      label_name: 'project',
      label_value: 'demo',
    });
    await admin(api().patch('/api/v1/agents/s6-a-renamed')).send({ name: 's6-a' }).expect(200);
  });
});

describe('S6-M2 case 2: a key restricted to two values, with a limit on each', () => {
  it('counts demo and other separately, and refuses a request without project', async () => {
    await createKey('s6-c', {}, { project: ['demo', 'other'] });
    await createLimit({ label_name: 'project', label_value: 'demo' });
    await createLimit({ label_name: 'project', label_value: 'other' });

    await spend('s6-c', 21, { project: 'demo' });
    const demo = await send('s6-c', 'project=demo');
    expect(demo.text).toContain('for project: demo.');
    const other = await send('s6-c', 'project=other');
    expect(blocked(other)).toBe(false);
    expect(refused(other)).toBe(false);

    await spend('s6-c', 21, { project: 'other' });
    const otherBlocked = await send('s6-c', 'project=other');
    expect(otherBlocked.text).toContain(
      'Limit reached: $20.00 per month for project: other. $21.00 used.',
    );

    const none = await send('s6-c');
    expect(none.status).toBe(403);
    expect(none.text).toContain(
      'This key only accepts project: demo, other. The request sent no project. Add it with the x-manifest-labels header.',
    );
    expect(none.errorCode).toBe('M205');
  });
});

describe('M205 on every proxy route (LEAD-D20)', () => {
  it('answers the same 403 body on /v1/messages as on /v1/chat/completions', async () => {
    await createKey('s6-f', {}, { project: ['demo'] });
    const res = await api()
      .post('/v1/messages')
      .set('Authorization', `Bearer ${secrets.get('s6-f')}`)
      .set('x-manifest-labels', 'project=acme')
      .send({ model: 'auto', max_tokens: 16, messages: [{ role: 'user', content: 'hi' }] })
      .expect(403);
    expect(res.body).toEqual({
      error: {
        message: expect.stringContaining(
          '[🦚 Manifest M205] This key only accepts project: demo. The request sent project: acme.',
        ),
        type: 'invalid_request_error',
      },
    });
  });
});

describe('S6-M2 case 3: a key limit, no restriction', () => {
  it('counts every project toward the same $20, and follows a rename', async () => {
    await createKey('s6-d');
    const ruleId = await createLimit({ agent_name: 's6-d' });

    await spend('s6-d', 8, { project: 'x' });
    await spend('s6-d', 8, { project: 'y' });
    const counting = await send('s6-d', 'project=z');
    expect(blocked(counting)).toBe(false);

    await spend('s6-d', 5, {});
    for (const header of [undefined, 'project=x', 'project=new']) {
      const answer = await send('s6-d', header);
      expect(answer.text).toContain(
        'Limit reached: $20.00 per month for key s6-d. $21.00 used. Adjust it here: ',
      );
      expect(answer.text).toContain('/keys/s6-d/guardrails See');
    }

    await admin(api().patch('/api/v1/agents/s6-d')).send({ name: 's6-d2' }).expect(200);
    const [rule] = await ds.query(
      `SELECT target_type, agent_name FROM notification_rules WHERE id = $1`,
      [ruleId],
    );
    expect(rule).toEqual({ target_type: 'agent', agent_name: 's6-d2' });
  });
});

describe('the limits API', () => {
  it('lists the rules and the logs of a label pair, and the label rules of a key', async () => {
    await createKey('s6-e', { project: 'listed' });
    const ruleId = await createLimit({ label_name: 'project', label_value: 'listed' }, 1);
    await createLimit({ label_name: 'project', label_value: 'elsewhere' }, 1);
    await spend('s6-e', 2, { project: 'listed' });
    // The test database has no Better Auth "user" table: resolve no recipient,
    // so the block writes its log and sends no email.
    jest.spyOn(app.get(NotificationLogService), 'resolveRecipientEmail').mockResolvedValue(null);
    const answer = await send('s6-e');
    expect(answer.text).toContain('for project: listed.');

    const rules = await admin(
      api().get('/api/v1/notifications?label_name=project&label_value=listed'),
    ).expect(200);
    expect(rules.body.map((r: { id: string }) => r.id)).toEqual([ruleId]);

    let logs: request.Response | undefined;
    for (let i = 0; i < 50; i++) {
      logs = await admin(
        api().get('/api/v1/notifications/logs?label_name=project&label_value=listed'),
      ).expect(200);
      if (logs.body.length > 0) break;
      await delay(50);
    }
    expect(logs!.body[0]).toEqual(
      expect.objectContaining({ target_label: 'project: listed', agent_name: null }),
    );

    const forKey = await admin(
      api().get('/api/v1/notifications/label-rules?agent_name=s6-e'),
    ).expect(200);
    expect(forKey.body.map((r: { label_value: string }) => r.label_value)).toEqual(['listed']);
    expect(forKey.body[0].trigger_count).toBe(1);
  });

  it('refuses both targets, neither, and a token limit under 1', async () => {
    const both = await admin(api().post('/api/v1/notifications'))
      .send({
        agent_name: 's6-e',
        label_name: 'project',
        label_value: 'x',
        metric_type: 'cost',
        threshold: 1,
        period: 'day',
      })
      .expect(400);
    expect(both.body.message).toContain('not both and not neither');
    await admin(api().post('/api/v1/notifications'))
      .send({ metric_type: 'cost', threshold: 1, period: 'day' })
      .expect(400);
    const tokens = await admin(api().post('/api/v1/notifications'))
      .send({
        label_name: 'project',
        label_value: 'x',
        metric_type: 'tokens',
        threshold: 0.5,
        period: 'day',
      })
      .expect(400);
    expect(tokens.body.message).toBe('A token limit is at least 1 token.');
    const cent = await admin(api().post('/api/v1/notifications'))
      .send({
        label_name: 'project',
        label_value: 'x',
        metric_type: 'cost',
        threshold: 0.01,
        period: 'month',
      })
      .expect(201);

    // S6-V1: switching that $0.01 rule to tokens alone would store a 0.01-token limit.
    const switched = await admin(api().patch(`/api/v1/notifications/${cent.body.id}`))
      .send({ metric_type: 'tokens' })
      .expect(400);
    expect(switched.body.message).toBe('A token limit is at least 1 token.');
    const [stored] = await ds.query(
      `SELECT metric_type, threshold FROM notification_rules WHERE id = $1`,
      [cent.body.id],
    );
    expect(stored).toEqual({ metric_type: 'cost', threshold: '0.010000' });
  });
});
