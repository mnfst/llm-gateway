/**
 * Limit windows, amounts and history against a real database: an hourly block
 * limit counts the current clock hour, thresholds take a trillion and refuse
 * fractions of a token, a string is no boolean, and a block's log records
 * when its period resets.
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
const secrets = new Map<string, string>();

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  // The test database has no Better Auth "user" table: resolve no recipient,
  // so a block writes its log and sends no email.
  jest.spyOn(app.get(NotificationLogService), 'resolveRecipientEmail').mockResolvedValue(null);
});

afterAll(async () => {
  jest.restoreAllMocks();
  await app.close();
});

afterEach(async () => {
  await ds.query(`DELETE FROM notification_logs`);
  await ds.query(`DELETE FROM notification_rules WHERE tenant_id = $1`, [TEST_TENANT_ID]);
  await ds.query(`DELETE FROM agent_messages WHERE tenant_id = $1 AND agent_name LIKE 'acc-%'`, [
    TEST_TENANT_ID,
  ]);
});

async function createKey(name: string): Promise<void> {
  const created = await admin(api().post('/api/v1/agents')).send({ name }).expect(201);
  secrets.set(name, created.body.apiKey as string);
}

function createLimit(body: Record<string, unknown>) {
  return admin(api().post('/api/v1/notifications')).send({
    metric_type: 'tokens',
    period: 'month',
    action: 'block',
    ...body,
  });
}

/** One Provider Attempt of `keyName` at `when`, of `tokens` input tokens. */
async function spend(keyName: string, tokens: number, when: Date): Promise<void> {
  const [agent] = await ds.query(`SELECT id FROM agents WHERE tenant_id = $1 AND name = $2`, [
    TEST_TENANT_ID,
    keyName,
  ]);
  await ds.query(
    `INSERT INTO agent_messages (id, tenant_id, agent_id, timestamp, status, model, provider,
       input_tokens, output_tokens, cost_usd, agent_name, user_id)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', 'openai', $5, 0, 0, $6, 'test-user-001')`,
    [randomUUID(), TEST_TENANT_ID, agent.id, toLocalSqlTimestamp(when), tokens, keyName],
  );
}

/**
 * Waits until the test sits well inside one period: not in the 2 seconds after
 * its start (a check's upper bound is "now" to the second), and not in the 15
 * seconds before its end (spend dated now and the check after it must fall in
 * the same period). Answers the start of the period the test then runs in.
 */
async function insidePeriod(startOf: (d: Date) => Date, next: (start: Date) => Date) {
  const now = Date.now();
  const sinceStart = now - startOf(new Date(now)).getTime();
  const untilEnd = next(startOf(new Date(now))).getTime() - now;
  if (sinceStart < 2_000) await delay(2_000 - sinceStart);
  else if (untilEnd < 15_000) await delay(untilEnd + 2_000);
  return startOf(new Date());
}

const hourStart = (d: Date) => {
  const start = new Date(d);
  start.setMinutes(0, 0, 0);
  return start;
};
const nextHour = (start: Date) => new Date(start.getTime() + 3_600_000);
const dayStart = (d: Date) => {
  const start = new Date(d);
  start.setHours(0, 0, 0, 0);
  return start;
};
const nextDay = (start: Date) =>
  new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);

/** A minute ago, or the period start when the period is younger than that. */
const recentIn = (start: Date) => new Date(Math.max(Date.now() - 60_000, start.getTime()));

async function isBlocked(keyName: string): Promise<boolean> {
  const res = await api()
    .post('/v1/chat/completions')
    .set('Authorization', `Bearer ${secrets.get(keyName)}`)
    .send({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] });
  return JSON.stringify(res.body).includes('Manifest M200');
}

describe('an hourly block limit', () => {
  it('counts the current clock hour only', async () => {
    await createKey('acc-hour');
    await createLimit({ agent_name: 'acc-hour', threshold: 100, period: 'hour' }).expect(201);

    // One second before the top of this hour: the previous period.
    const topOfHour = await insidePeriod(hourStart, nextHour);
    await spend('acc-hour', 500, new Date(topOfHour.getTime() - 1_000));
    expect(await isBlocked('acc-hour')).toBe(false);

    await spend('acc-hour', 500, recentIn(topOfHour));
    expect(await isBlocked('acc-hour')).toBe(true);
  });
});

describe('a block log', () => {
  it('records a usage past a billion tokens, and the next local midnight as its reset', async () => {
    await createKey('acc-day');
    const rule = await createLimit({
      agent_name: 'acc-day',
      threshold: 1_000_000_000,
      period: 'day',
    }).expect(201);

    const midnight = await insidePeriod(dayStart, nextDay);
    await spend('acc-day', 1_500_000_000, recentIn(midnight));
    expect(await isBlocked('acc-day')).toBe(true);

    let logs: Array<{ period_start: Date; period_end: Date; actual_value: string }> = [];
    for (let i = 0; i < 50 && logs.length === 0; i++) {
      logs = await ds.query(
        `SELECT period_start, period_end, actual_value FROM notification_logs WHERE rule_id = $1`,
        [rule.body.id],
      );
      if (logs.length === 0) await delay(50);
    }
    const nextMidnight = nextDay(midnight);
    expect(toLocalSqlTimestamp(logs[0].period_start)).toBe(toLocalSqlTimestamp(midnight));
    expect(toLocalSqlTimestamp(logs[0].period_end)).toBe(toLocalSqlTimestamp(nextMidnight));
    expect(Number(logs[0].actual_value)).toBe(1_500_000_000);
  });
});

describe('limit thresholds', () => {
  it('take up to a trillion, refuse more, and refuse a fraction of a token', async () => {
    await createLimit({ tag_name: 'team', tag_value: 'big', threshold: 1e9 }).expect(201);
    await createLimit({ tag_name: 'team', tag_value: 'big', threshold: 1e12 }).expect(201);

    const tooHigh = await createLimit({ tag_name: 'team', tag_value: 'big', threshold: 1e12 + 1 });
    expect(tooHigh.status).toBe(400);
    expect(tooHigh.body.message).toEqual(['A limit is at most 1,000,000,000,000.']);

    const fraction = await createLimit({ tag_name: 'team', tag_value: 'big', threshold: 1500.5 });
    expect(fraction.status).toBe(400);
    expect(fraction.body.message).toBe('A token limit is a whole number of tokens.');

    await createLimit({
      tag_name: 'team',
      tag_value: 'big',
      metric_type: 'cost',
      threshold: 0.5,
    }).expect(201);
  });

  it('refuses a fraction of a token on update too', async () => {
    const rule = await createLimit({ tag_name: 'team', tag_value: 'big', threshold: 100 });
    const res = await admin(api().patch(`/api/v1/notifications/${rule.body.id}`))
      .send({ threshold: 1500.5 })
      .expect(400);
    expect(res.body.message).toBe('A token limit is a whole number of tokens.');
  });
});

describe('PATCH is_active', () => {
  it('refuses a string, and a boolean false turns the rule off', async () => {
    const rule = await createLimit({ tag_name: 'team', tag_value: 'big', threshold: 100 });
    const id = rule.body.id as string;
    await admin(api().patch(`/api/v1/notifications/${id}`))
      .send({ is_active: false })
      .expect(200);

    await admin(api().patch(`/api/v1/notifications/${id}`))
      .send({ is_active: 'false' })
      .expect(400);
    const [stored] = await ds.query(`SELECT is_active FROM notification_rules WHERE id = $1`, [id]);
    expect(stored.is_active).toBe(false);
  });
});
