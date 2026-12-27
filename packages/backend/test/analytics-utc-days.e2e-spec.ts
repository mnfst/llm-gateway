/**
 * @jest-environment ./test/paris-timezone.environment.js
 *
 * Every analytics day bucket is a UTC day (LEAD-D24, S9-V1), whatever the
 * timezone of the Node process and of the Postgres session. The session here
 * runs in Europe/Paris (PGOPTIONS), and the process too: the environment above
 * sets TZ=Europe/Paris before this file loads (a test file cannot, Jest gives
 * it a copy of process.env). Requests sit 30 minutes on each side of a UTC
 * midnight: "By key", "By team", a tag filter and the aggregate chart must put
 * them on the same UTC days, with the rollup read on and off. Hourly buckets
 * stay in the process's local hours, the slots the dashboard draws, on every path.
 */
process.env['PGOPTIONS'] = '-c timezone=Europe/Paris';

import { INestApplication } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { AgentUsageDailyService } from '../src/analytics/services/agent-usage-daily.service';
import { storageTimeZone, toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { AddAgentUsageDaily1802800000000 } from '../src/database/migrations/1802800000000-AddAgentUsageDaily';

jest.setTimeout(30_000);

let app: INestApplication;
let ds: DataSource;

const get = (path: string) =>
  request(app.getHttpServer()).get(path).set('x-api-key', TEST_API_KEY).expect(200);

const KEYS = [
  { name: 'utc-alpha', tags: { team: 'alpha' } },
  { name: 'utc-beta', tags: { team: 'beta' } },
  { name: 'utc-plain', tags: {} },
] as const;

interface Row {
  team: string;
  when: Date;
}
const rows: Row[] = [];
let beforeMidnightDay = '';
let afterMidnightDay = '';

type Series = { agents: string[]; timeseries: Array<Record<string, number | string>> };
type Usage = { messageUsage: Series; tokenUsage: Series; costUsage: Series };

async function insertRequest(agentId: string, agentName: string, tags: object, when: Date) {
  const requestId = uuid();
  // The pg driver writes a JS Date in the process's local time: so does this.
  const timestamp = toLocalSqlTimestamp(when);
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, timestamp, status, requested_model, agent_name, user_id, tags)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', $5, 'test-user-001', $6::jsonb)`,
    [requestId, TEST_TENANT_ID, agentId, timestamp, agentName, JSON.stringify(tags)],
  );
  await ds.query(
    `INSERT INTO agent_messages (id, request_id, tenant_id, agent_id, timestamp, status, model, provider,
       auth_type, input_tokens, output_tokens, cost_usd, agent_name, user_id, tags)
     VALUES ($1, $2, $3, $4, $5, 'ok', 'gpt-4o', 'openai', 'api_key', 100, 20, 0.001, $6, 'test-user-001', $7::jsonb)`,
    [uuid(), requestId, TEST_TENANT_ID, agentId, timestamp, agentName, JSON.stringify(tags)],
  );
}

async function clearCache(): Promise<void> {
  const cache = app.get<{ clear?: () => unknown; reset?: () => unknown }>(CACHE_MANAGER);
  if (typeof cache.clear === 'function') await cache.clear();
  else if (typeof cache.reset === 'function') await cache.reset();
}

const utcDay = (when: Date) => when.toISOString().slice(0, 10);

/** The process's local hour, as the dashboard keys hourly slots. */
function localHour(when: Date): string {
  const hour = new Date(when.getTime());
  hour.setMinutes(0, 0, 0);
  return toLocalSqlTimestamp(hour).replace(' ', 'T');
}

/** Requests per bucket, every series added up. */
function perBucket(series: Series, bucketField: string): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const point of series.timeseries) {
    const bucket = String(point[bucketField]);
    const count = series.agents.reduce((sum, name) => sum + Number(point[name] ?? 0), 0);
    if (count > 0) totals[bucket] = (totals[bucket] ?? 0) + count;
  }
  return totals;
}

function expected(bucketOf: (when: Date) => string, team?: string, since = 0) {
  const totals: Record<string, number> = {};
  for (const row of rows) {
    if (team !== undefined && row.team !== team) continue;
    if (row.when.getTime() < since) continue;
    const bucket = bucketOf(row.when);
    totals[bucket] = (totals[bucket] ?? 0) + 1;
  }
  return totals;
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  const runner = ds.createQueryRunner();
  await runner.connect();
  try {
    await new AddAgentUsageDaily1802800000000().up(runner);
  } finally {
    await runner.release();
  }
  // The UTC midnight that opens the day before yesterday: both sides stay
  // inside 7d, and the request of the last two hours (today, or yesterday
  // before 01:30 UTC) never lands on either of their days, whatever the time.
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  midnight.setUTCDate(midnight.getUTCDate() - 2);
  const before = new Date(midnight.getTime() - 30 * 60_000);
  const after = new Date(midnight.getTime() + 30 * 60_000);
  beforeMidnightDay = utcDay(before);
  afterMidnightDay = utcDay(after);
  const recent = new Date(Date.now() - 90 * 60_000);
  for (const key of KEYS) {
    await request(app.getHttpServer())
      .post('/api/v1/agents')
      .set('x-api-key', TEST_API_KEY)
      .send({ name: key.name, tags: key.tags })
      .expect(201);
    const [{ id }] = (await ds.query(
      `SELECT id FROM agents WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, key.name],
    )) as Array<{ id: string }>;
    const team = 'team' in key.tags ? key.tags.team : '__none__';
    // One request before midnight, two after it, one in the last two hours.
    for (const when of [before, after, after, recent]) {
      await insertRequest(id, key.name, key.tags, when);
      rows.push({ team, when });
    }
  }
  await app.get(AgentUsageDailyService).processBatch(250);
});

afterAll(async () => {
  delete process.env['AGENT_USAGE_DAILY_READS'];
  await app.close();
});

it('the Node process runs in Europe/Paris, not UTC', () => {
  expect(process.env['TZ']).toBe('Europe/Paris');
  expect(storageTimeZone()).toBe('Europe/Paris');
  expect(storageTimeZone()).not.toBe('UTC');
  // Paris is never on UTC: one or two hours ahead, whatever the season.
  expect([-60, -120]).toContain(new Date().getTimezoneOffset());
});

it('the Postgres session runs in Europe/Paris', async () => {
  const [{ TimeZone }] = (await ds.query('SHOW timezone')) as Array<{ TimeZone: string }>;
  expect(TimeZone).toBe('Europe/Paris');
});

describe.each([
  ['the rollup read on', 'true'],
  ['the rollup read off', 'false'],
])('7d day buckets with %s (LEAD-D24)', (_name, reads) => {
  beforeAll(async () => {
    process.env['AGENT_USAGE_DAILY_READS'] = reads;
    await clearCache();
  });

  it('"By key" puts each request on its UTC day', async () => {
    const byKey = (await get('/api/v1/overview/agents/usage?range=7d')).body as Usage;
    const days = perBucket(byKey.messageUsage, 'date');
    expect(days).toEqual(expected(utcDay));
    expect(days[beforeMidnightDay]).toBe(3);
    expect(days[afterMidnightDay]).toBe(6);
  });

  it('"By team" holds the same rows on the same days as "By key"', async () => {
    const byKey = (await get('/api/v1/overview/agents/usage?range=7d')).body as Usage;
    const byTeam = (await get('/api/v1/overview/agents/usage?range=7d&group_by=tag.team'))
      .body as Usage;
    for (const part of ['messageUsage', 'tokenUsage', 'costUsage'] as const) {
      const keyDays = perBucket(byKey[part], 'date');
      const teamDays = perBucket(byTeam[part], 'date');
      expect(Object.keys(teamDays).sort()).toEqual(Object.keys(keyDays).sort());
      for (const day of Object.keys(keyDays)) {
        expect(teamDays[day]).toBeCloseTo(keyDays[day]!, 6);
      }
    }
    const perKey = (await get('/api/v1/overview/per-agent-message-timeseries?range=7d'))
      .body as Series;
    const perTeam = (
      await get('/api/v1/overview/per-agent-message-timeseries?range=7d&group_by=tag.team')
    ).body as Series;
    expect(perBucket(perTeam, 'date')).toEqual(perBucket(perKey, 'date'));
    expect(perBucket(perKey, 'date')).toEqual(expected(utcDay));
  });

  it('a tag filter keeps its requests on their UTC days', async () => {
    const usage = (await get('/api/v1/overview/agents/usage?range=7d&tag.team=alpha'))
      .body as Usage;
    expect(perBucket(usage.messageUsage, 'date')).toEqual(expected(utcDay, 'alpha'));
    const overview = (await get('/api/v1/overview?range=7d&tag.team=alpha')).body as {
      message_usage: Array<{ date: string; count: number }>;
    };
    const days: Record<string, number> = {};
    for (const point of overview.message_usage) {
      if (Number(point.count) > 0) days[point.date] = Number(point.count);
    }
    expect(days).toEqual(expected(utcDay, 'alpha'));
  });

  it('the aggregate chart uses the same UTC days', async () => {
    const overview = (await get('/api/v1/overview?range=7d')).body as {
      message_usage: Array<{ date: string; count: number }>;
    };
    const days: Record<string, number> = {};
    for (const point of overview.message_usage) {
      if (Number(point.count) > 0) days[point.date] = Number(point.count);
    }
    expect(days).toEqual(expected(utcDay));
  });
});

describe('24h hour buckets', () => {
  it('"By key" and "By team" share the process-local hours', async () => {
    const since = Date.now() - 24 * 3_600_000;
    const byKey = (await get('/api/v1/overview/agents/usage?range=24h')).body as Usage;
    const byTeam = (await get('/api/v1/overview/agents/usage?range=24h&group_by=tag.team'))
      .body as Usage;
    const keyHours = perBucket(byKey.messageUsage, 'hour');
    expect(keyHours).toEqual(expected(localHour, undefined, since));
    expect(perBucket(byTeam.messageUsage, 'hour')).toEqual(keyHours);
    const alpha = (await get('/api/v1/overview/agents/usage?range=24h&tag.team=alpha'))
      .body as Usage;
    expect(perBucket(alpha.messageUsage, 'hour')).toEqual(expected(localHour, 'alpha', since));
  });
});
