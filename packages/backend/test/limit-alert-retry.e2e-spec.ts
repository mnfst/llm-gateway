/**
 * The email of a limit alert against a real database: a refused email is sent
 * later, by one replica only, a bounded number of times, and never once it no
 * longer says something true. Whatever happens to the email, a block blocks.
 */
jest.mock('@react-email/render', () => ({ render: async () => 'the alert' }));

import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { settlePendingWork } from '../src/common/utils/pending-work';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { ManifestRuntimeService } from '../src/common/services/manifest-runtime.service';
import { EmailProviderConfigService } from '../src/notifications/services/email-provider-config.service';
import { LimitCheckService } from '../src/notifications/services/limit-check.service';
import { LimitConsumptionCacheService } from '../src/notifications/services/limit-consumption-cache.service';
import { NotificationCronService } from '../src/notifications/services/notification-cron.service';
import { NotificationEmailService } from '../src/notifications/services/notification-email.service';
import { NotificationLogService } from '../src/notifications/services/notification-log.service';
import { NotificationRulesService } from '../src/notifications/services/notification-rules.service';

jest.setTimeout(30_000);

type Provider = 'up' | 'refuses' | 'loses the answer' | 'hangs';

let app: INestApplication;
let ds: DataSource;
let provider: Provider;
/** The subject of every email the provider was asked to send, and of those it accepted. */
let asked: string[];
let accepted: string[];
/** Two backend replicas: each has its own services over the same database. */
let replicas: NotificationCronService[];
/** Lets a provider that hangs accept the email at last. */
let answer: () => void;
let restoreFetch: () => void;
const env = { ...process.env };

const api = () => request(app.getHttpServer());
const admin = (test: request.Test) => test.set('x-api-key', TEST_API_KEY);

function stubEmailProvider(): () => void {
  const original = global.fetch;
  global.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (input !== 'https://api.resend.com/emails') return original(input, init);
    const { subject } = JSON.parse(init!.body as string) as { subject: string };
    asked.push(subject);
    if (provider === 'refuses') return new Response('down', { status: 500 });
    if (provider === 'hangs') await new Promise<void>((resolve) => (answer = resolve));
    accepted.push(subject);
    if (provider === 'loses the answer') throw new TypeError('fetch failed');
    return new Response('{}');
  }) as typeof fetch;
  return () => {
    global.fetch = original;
  };
}

const newReplica = () =>
  new NotificationCronService(
    app.get(NotificationRulesService),
    app.get(NotificationEmailService),
    app.get(EmailProviderConfigService),
    app.get(ManifestRuntimeService),
    app.get(NotificationLogService),
  );

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  // The test database has no Better Auth "user" table.
  jest
    .spyOn(app.get(NotificationLogService), 'resolveRecipientEmail')
    .mockResolvedValue('owner@example.test');
  process.env['EMAIL_PROVIDER'] = 'resend';
  process.env['EMAIL_API_KEY'] = 'test-key';
  restoreFetch = stubEmailProvider();
  for (const silent of ['error', 'log'] as const) jest.spyOn(console, silent).mockImplementation();
});

afterAll(async () => {
  restoreFetch();
  process.env = env;
  jest.restoreAllMocks();
  await app.close();
});

beforeEach(() => {
  provider = 'up';
  asked = [];
  accepted = [];
  replicas = [newReplica(), newReplica()];
});

afterEach(async () => {
  // A refused request does not wait for its alert: one still on its way would
  // find the tables cleared, and send its email during the next case.
  expect(await settlePendingWork(10_000)).toBe(0);
  await ds.query(`DELETE FROM notification_logs`);
  await ds.query(`DELETE FROM notification_rules`);
  await ds.query(`DELETE FROM agent_messages`);
});

/** A monthly token limit that the key has passed. */
async function exceededLimit(body: Record<string, unknown> = {}): Promise<string> {
  await ds.query(
    `INSERT INTO agent_messages (id, tenant_id, agent_id, timestamp, status, model, provider,
       input_tokens, output_tokens, cost_usd, agent_name, user_id, tags)
     SELECT $1, tenant_id, id, $2, 'ok', 'gpt-4o', 'openai', 500, 0, 0, name, 'test-user-001', '{"project":"retry"}'
       FROM agents WHERE tenant_id = $3 AND name = 'test-agent'`,
    [randomUUID(), toLocalSqlTimestamp(new Date(Date.now() - 1_000)), TEST_TENANT_ID],
  );
  const created = await admin(api().post('/api/v1/notifications'))
    .send({
      metric_type: 'tokens',
      threshold: 100,
      period: 'month',
      agent_name: 'test-agent',
      ...body,
    })
    .expect(201);
  return created.body.id as string;
}

/** Lets time pass for the pending emails, then runs the retry cron on both replicas. */
async function after(minutes: number): Promise<void> {
  await ds.query(
    `UPDATE notification_logs SET email_retry_at = email_retry_at - make_interval(mins => $1)`,
    [minutes],
  );
  await Promise.all(replicas.map((cron) => cron.retryFailedEmails()));
}

/** Two days of the retry cron and the hourly check, on both replicas. */
async function twoDays(): Promise<void> {
  for (let hour = 0; hour < 48; hour++) {
    await after(60);
    await Promise.all(replicas.map((cron) => cron.checkThresholds()));
  }
}

describe('a limit alert email', () => {
  it('goes out once when two replicas check the same limit at the same time', async () => {
    await exceededLimit();
    await Promise.all(replicas.map((cron) => cron.checkThresholds()));
    await twoDays();
    expect(asked).toEqual(['Warning: test-agent exceeded tokens threshold']);
  });

  it('is sent later, once, when the provider refused it', async () => {
    provider = 'refuses';
    await exceededLimit();
    await replicas[0].checkThresholds();
    expect(asked).toHaveLength(1);

    provider = 'up';
    await after(14);
    expect(asked).toHaveLength(1);
    await after(1);
    expect(accepted).toEqual(['Warning: test-agent exceeded tokens threshold']);
    await twoDays();
    expect(asked).toHaveLength(2);
  });

  it.each(['refuses', 'loses the answer'] as const)(
    'is sent three times at most over six hours by a provider that always %s',
    async (always) => {
      provider = always;
      await exceededLimit();
      await replicas[0].checkThresholds();
      for (const [minutes, total] of [
        [14, 1],
        [1, 2],
        [359, 2],
        [1, 3],
      ]) {
        await after(minutes);
        expect(asked).toHaveLength(total);
      }
      await twoDays();
      expect(asked).toHaveLength(3);
    },
  );

  it('is not sent twice when the replica that sends it dies', async () => {
    provider = 'hangs';
    await exceededLimit();
    void replicas[0].checkThresholds();
    while (asked.length === 0) await new Promise((r) => setTimeout(r, 10));
    replicas = [newReplica(), newReplica()];

    provider = 'up';
    await twoDays();
    expect(asked).toHaveLength(1);
  });

  it('waits while the usage is under a raised limit, and follows the limit as it is now', async () => {
    provider = 'refuses';
    const id = await exceededLimit();
    await replicas[0].checkThresholds();
    provider = 'up';

    const patch = (body: object) =>
      admin(api().patch(`/api/v1/notifications/${id}`))
        .send(body)
        .expect(200);
    await patch({ threshold: 1_000 });
    await twoDays();
    await patch({ threshold: 200, is_active: false });
    await twoDays();
    expect(asked).toHaveLength(1);

    await patch({ is_active: true });
    await twoDays();
    expect(asked).toHaveLength(2);
  });

  it.each([
    ['the limit was deleted', `DELETE FROM notification_rules`],
    [
      'its period is over',
      `UPDATE notification_logs SET period_start = period_start - interval '1 month'`,
    ],
  ])('is dropped when %s', async (_case, change) => {
    provider = 'refuses';
    await exceededLimit();
    await replicas[0].checkThresholds();
    provider = 'up';
    await ds.query(change);
    await after(15);
    expect(asked).toHaveLength(1);
    const [log] = await ds.query(`SELECT email_retry_at FROM notification_logs`);
    expect(log).toEqual({ email_retry_at: null });
  });
});

describe('a block limit whose email fails', () => {
  it.each([
    ['a key', {}, 'Blocked: KEY reached tokens limit'],
    [
      'a tag',
      { agent_name: undefined, tag_name: 'project', tag_value: 'retry' },
      'Blocked: project: retry reached tokens limit',
    ],
  ])('blocks %s all the same, and the email is sent later', async (_case, target, subject) => {
    const created = await admin(api().post('/api/v1/agents')).send({
      name: `blocked-${randomUUID().slice(0, 8)}`,
      tags: { project: 'retry' },
    });
    const keyName = created.body.agent.name as string;
    provider = 'refuses';
    await exceededLimit({ action: 'block', agent_name: keyName, ...target });
    await ds.query(
      `UPDATE agent_messages SET agent_name = $1::varchar, agent_id = (SELECT id FROM agents WHERE name = $1::varchar)`,
      [keyName],
    );
    const isBlocked = async () => {
      const res = await api()
        .post('/v1/chat/completions')
        .set('Authorization', `Bearer ${created.body.apiKey}`)
        .send({ model: 'auto', messages: [{ role: 'user', content: 'hi' }] });
      return JSON.stringify(res.body).includes('Manifest M200');
    };
    expect(await isBlocked()).toBe(true);
    while (asked.length === 0) await new Promise((r) => setTimeout(r, 10));
    expect(await isBlocked()).toBe(true);

    provider = 'up';
    await twoDays();
    expect(await isBlocked()).toBe(true);
    const expected = subject.replace('KEY', keyName);
    expect(asked).toEqual([expected, expected]);
    expect(accepted).toEqual([expected]);
  });

  it.each([
    ['a key', { agent_name: 'test-agent' }],
    ['a tag', { agent_name: undefined, tag_name: 'project', tag_value: 'retry' }],
  ])('emails once for %s when every sender meets at the same moment', async (_case, target) => {
    const id = await exceededLimit({ action: 'both', ...target });
    const log = app.get(NotificationLogService);
    const checks = [0, 1].map(
      () =>
        new LimitCheckService(
          app.get(NotificationRulesService),
          app.get(NotificationEmailService),
          app.get(EmailProviderConfigService),
          app.get(ManifestRuntimeService),
          log,
          app.get(LimitConsumptionCacheService),
        ),
    );
    const refusedRequests = () =>
      Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          checks[i % 2].checkLimits(TEST_TENANT_ID, 'test-agent', { project: 'retry' }),
        ),
      );

    // Nobody goes on until all 42 senders have read that no alert was logged.
    const { hasAlreadySent } = NotificationLogService.prototype;
    let readers = 0;
    let release!: () => void;
    const allHaveRead = new Promise<void>((resolve) => (release = resolve));
    const read = jest.spyOn(log, 'hasAlreadySent').mockImplementation(async (...args) => {
      expect(await hasAlreadySent.apply(log, args)).toBe(false);
      if (++readers === 42) release();
      await allHaveRead;
      return false;
    });
    const insert = jest.spyOn(log, 'insertLog');
    provider = 'hangs';
    const hourly = Promise.all(replicas.map((cron) => cron.checkThresholds()));
    expect(await refusedRequests()).not.toContain(null);
    while (asked.length === 0) await new Promise((r) => setTimeout(r, 10));
    read.mockRestore();

    // The first email is still on its way: more requests, both crons, an edited limit.
    await admin(api().patch(`/api/v1/notifications/${id}`))
      .send({ threshold: 200 })
      .expect(200);
    expect(await refusedRequests()).not.toContain(null);
    await twoDays();
    answer();
    await hourly;
    expect(await settlePendingWork(10_000)).toBe(0);
    await twoDays();

    expect(insert).toHaveBeenCalledTimes(42);
    insert.mockRestore();
    expect(asked).toHaveLength(1);
    expect(accepted).toHaveLength(1);
  });
});
