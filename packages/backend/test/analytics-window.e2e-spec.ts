/**
 * One window per range on every Overview path (LEAD-D14, S4-V1). The data
 * spans the start of the 7d window: one request one minute before UTC midnight
 * of the window's first day (inside a rolling 7-day window, outside the whole
 * days the agent_usage_daily rollup reads) and one a minute after it. The
 * cards, "By key", "By team" and every label filter must count the same rows,
 * with the rollup read on and off.
 */
import { INestApplication } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { AgentUsageDailyService } from '../src/analytics/services/agent-usage-daily.service';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { rangeStartDay } from '../src/common/utils/range.util';
import { AddAgentUsageDaily1802800000000 } from '../src/database/migrations/1802800000000-AddAgentUsageDaily';

jest.setTimeout(30_000);

let app: INestApplication;
let ds: DataSource;

const get = (path: string) =>
  request(app.getHttpServer()).get(path).set('x-api-key', TEST_API_KEY).expect(200);

interface Totals {
  requests: number;
  tokens: number;
  cost: number;
}

const KEYS = [
  { name: 'window-alpha', labels: { team: 'alpha' } },
  { name: 'window-beta', labels: { team: 'beta' } },
  { name: 'window-plain', labels: {} },
] as const;

const inside: Totals = { requests: 0, tokens: 0, cost: 0 };
const insideByTeam: Record<string, Totals> = {};
let outsideCount = 0;
let outsideTime = 0;

async function insertRequest(
  agentId: string,
  agentName: string,
  labels: Record<string, string>,
  when: Date,
  index: number,
): Promise<{ tokens: number; cost: number }> {
  const requestId = uuid();
  const timestamp = toLocalSqlTimestamp(when);
  const input = 200 + index * 11;
  const output = 50 + index * 3;
  const cost = Number((0.00113 * (index + 1)).toFixed(6));
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, timestamp, status, requested_model, agent_name, user_id, labels)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', $5, 'test-user-001', $6::jsonb)`,
    [requestId, TEST_TENANT_ID, agentId, timestamp, agentName, JSON.stringify(labels)],
  );
  await ds.query(
    `INSERT INTO agent_messages (id, request_id, tenant_id, agent_id, timestamp, status, model, provider,
       auth_type, input_tokens, output_tokens, cost_usd, agent_name, user_id, labels)
     VALUES ($1, $2, $3, $4, $5, 'ok', 'gpt-4o', 'openai', 'api_key', $6, $7, $8, $9, 'test-user-001', $10::jsonb)`,
    [
      uuid(),
      requestId,
      TEST_TENANT_ID,
      agentId,
      timestamp,
      input,
      output,
      cost,
      agentName,
      JSON.stringify(labels),
    ],
  );
  return { tokens: input + output, cost };
}

async function clearCache(): Promise<void> {
  const cache = app.get<{ clear?: () => unknown; reset?: () => unknown }>(CACHE_MANAGER);
  if (typeof cache.clear === 'function') await cache.clear();
  else if (typeof cache.reset === 'function') await cache.reset();
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  // The test helper synchronizes entities; the rollup table is migration-owned.
  const runner = ds.createQueryRunner();
  await runner.connect();
  try {
    await new AddAgentUsageDaily1802800000000().up(runner);
  } finally {
    await runner.release();
  }
  const windowStart = new Date(`${rangeStartDay('7d')}T00:00:00.000Z`);
  const now = Date.now();
  let index = 0;
  for (const key of KEYS) {
    await request(app.getHttpServer())
      .post('/api/v1/agents')
      .set('x-api-key', TEST_API_KEY)
      .send({ name: key.name, labels: key.labels })
      .expect(201);
    const [{ id }] = (await ds.query(
      `SELECT id FROM agents WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, key.name],
    )) as Array<{ id: string }>;
    const team = 'team' in key.labels ? key.labels.team : '__none__';
    const sums = (insideByTeam[team] = { requests: 0, tokens: 0, cost: 0 });
    // One minute before the window: counted by a rolling 7-day window, never
    // by the whole days of the rollup.
    outsideTime = windowStart.getTime() - 60_000;
    await insertRequest(id, key.name, key.labels, new Date(outsideTime), index++);
    outsideCount += 1;
    const insideTimes = [windowStart.getTime() + 60_000, now - 30 * 60_000, now - 5 * 60_000];
    for (const time of insideTimes) {
      const { tokens, cost } = await insertRequest(
        id,
        key.name,
        key.labels,
        new Date(time),
        index++,
      );
      sums.requests += 1;
      sums.tokens += tokens;
      sums.cost += cost;
      inside.requests += 1;
      inside.tokens += tokens;
      inside.cost += cost;
    }
  }
  await app.get(AgentUsageDailyService).processBatch(250);
});

afterAll(async () => {
  delete process.env['AGENT_USAGE_DAILY_READS'];
  await app.close();
});

type Usage = Record<
  'messageUsage' | 'tokenUsage' | 'costUsage',
  { agents: string[]; timeseries: Array<Record<string, number | string>> }
>;

function seriesTotals(usage: Usage): Totals {
  const sum = (series: Usage['messageUsage']) =>
    series.timeseries.reduce(
      (total, row) => total + series.agents.reduce((s, key) => s + Number(row[key] ?? 0), 0),
      0,
    );
  return {
    requests: sum(usage.messageUsage),
    tokens: sum(usage.tokenUsage),
    cost: sum(usage.costUsage),
  };
}

function cardTotals(body: {
  summary: {
    messages: { value: number };
    tokens_today: { value: number };
    cost_today: { value: number };
  };
}): Totals {
  return {
    requests: body.summary.messages.value,
    tokens: body.summary.tokens_today.value,
    cost: body.summary.cost_today.value,
  };
}

function expectTotals(actual: Totals, expected: Totals): void {
  expect(actual.requests).toBe(expected.requests);
  expect(actual.tokens).toBe(expected.tokens);
  expect(actual.cost.toFixed(6)).toBe(expected.cost.toFixed(6));
}

describe.each([
  ['the rollup read on', 'true'],
  ['the rollup read off', 'false'],
])('7d window with %s (LEAD-D14)', (_name, reads) => {
  beforeAll(async () => {
    process.env['AGENT_USAGE_DAILY_READS'] = reads;
    await clearCache();
  });

  it('the data spans the start of the window', () => {
    expect(outsideCount).toBe(3);
    expect(inside.requests).toBe(9);
  });

  it('the fast and full cards count the requests inside the window only', async () => {
    expectTotals(cardTotals((await get('/api/v1/overview?range=7d&fast=true')).body), inside);
    expectTotals(cardTotals((await get('/api/v1/overview?range=7d')).body), inside);
  });

  it('"By key" and "By team" add up to the cards', async () => {
    expectTotals(seriesTotals((await get('/api/v1/overview/agents/usage?range=7d')).body), inside);
    const byTeam = (await get('/api/v1/overview/agents/usage?range=7d&group_by=label.team'))
      .body as Usage;
    expectTotals(seriesTotals(byTeam), inside);
    expect([...byTeam.messageUsage.agents].sort()).toEqual(['__none__', 'alpha', 'beta']);
  });

  it('each label filter counts its own requests, and never more than no filter', async () => {
    for (const team of ['alpha', 'beta']) {
      const filtered = cardTotals(
        (await get(`/api/v1/overview?range=7d&fast=true&label.team=${team}`)).body,
      );
      expectTotals(filtered, insideByTeam[team]);
      expect(filtered.requests).toBeLessThanOrEqual(inside.requests);
      const usage = (await get(`/api/v1/overview/agents/usage?range=7d&label.team=${team}`))
        .body as Usage;
      expectTotals(seriesTotals(usage), insideByTeam[team]);
    }
  });

  it('the per-key charts use the same window, and the Requests log stays rolling (S4-D6)', async () => {
    const perKey = (await get('/api/v1/overview/per-agent-message-timeseries?range=7d')).body as {
      agents: string[];
      timeseries: Array<Record<string, number | string>>;
    };
    expect(
      seriesTotals({ messageUsage: perKey, tokenUsage: perKey, costUsage: perKey }).requests,
    ).toBe(inside.requests);
    const log = (await get('/api/v1/messages?range=7d&limit=50')).body as { total_count: number };
    const rollingStart = Date.now() - 7 * 24 * 3_600_000;
    expect(log.total_count).toBe(
      inside.requests + (outsideTime >= rollingStart ? outsideCount : 0),
    );
  });
});
