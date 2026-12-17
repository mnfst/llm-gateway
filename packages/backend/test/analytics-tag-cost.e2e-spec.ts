/**
 * Analytics cost follow-ups of the key tags (PR 4), against a real database:
 * a platform filter reads the daily rollup with the same totals as the raw
 * rows (WP4.1), a tag group-by returns the top 20 values and "__other__"
 * (WP4.3), and refused filters say why (WP4.4).
 */
import { INestApplication } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { MAX_TAG_FILTERS, MAX_TAG_SERIES } from 'manifest-shared';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';
import { AgentUsageDailyService } from '../src/analytics/services/agent-usage-daily.service';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { rangeStartDay } from '../src/common/utils/range.util';
import { TAG_FILTERS_REFUSED_MESSAGE } from '../src/common/pipes/global-validation.pipe';
import { AddAgentUsageDaily1802800000000 } from '../src/database/migrations/1802800000000-AddAgentUsageDaily';

jest.setTimeout(60_000);

let app: INestApplication;
let ds: DataSource;

const get = (path: string) => request(app.getHttpServer()).get(path).set('x-api-key', TEST_API_KEY);

const KEYS = [
  { name: 'cost-claw', platform: 'openclaw' },
  { name: 'cost-hermes', platform: 'hermes' },
  { name: 'cost-plain', platform: undefined },
] as const;
/** Values of the `user` tag: more than the series cap. */
const USERS = MAX_TAG_SERIES + 5;

let index = 0;

async function insertRequest(
  agentId: string,
  agentName: string,
  tags: Record<string, string>,
  when: Date,
): Promise<void> {
  const requestId = uuid();
  const timestamp = toLocalSqlTimestamp(when);
  const i = index++;
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, timestamp, status, requested_model, agent_name, user_id, tags)
     VALUES ($1, $2, $3, $4, 'ok', 'gpt-4o', $5, 'test-user-001', $6::jsonb)`,
    [requestId, TEST_TENANT_ID, agentId, timestamp, agentName, JSON.stringify(tags)],
  );
  await ds.query(
    `INSERT INTO agent_messages (id, request_id, tenant_id, agent_id, timestamp, status, model, provider,
       auth_type, input_tokens, output_tokens, cost_usd, agent_name, user_id, tags)
     VALUES ($1, $2, $3, $4, $5, 'ok', 'gpt-4o', 'openai', 'api_key', $6, $7, $8, $9, 'test-user-001', $10::jsonb)`,
    [
      uuid(),
      requestId,
      TEST_TENANT_ID,
      agentId,
      timestamp,
      100 + i * 7,
      30 + i * 3,
      Number((0.00071 * (i + 1)).toFixed(6)),
      agentName,
      JSON.stringify(tags),
    ],
  );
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
  const windowStart = new Date(`${rangeStartDay('7d')}T00:00:00.000Z`).getTime();
  const now = Date.now();
  for (const [k, key] of KEYS.entries()) {
    await request(app.getHttpServer())
      .post('/api/v1/agents')
      .set('x-api-key', TEST_API_KEY)
      .send({ name: key.name, agent_platform: key.platform })
      .expect(201);
    const [{ id }] = (await ds.query(
      `SELECT id FROM agents WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, key.name],
    )) as Array<{ id: string }>;
    // Previous window: whole days before the 7d window (the trend arrows).
    for (let j = 0; j <= k; j++) {
      await insertRequest(id, key.name, {}, new Date(windowStart - (2 + j) * 86_400_000));
    }
    // Current window: one request per `user` value on the first key, a few elsewhere.
    const count = k === 0 ? USERS : 3 + k;
    for (let j = 0; j < count; j++) {
      const tags: Record<string, string> =
        k === 0 ? { user: `u${String(j).padStart(2, '0')}` } : {};
      await insertRequest(id, key.name, tags, new Date(now - (60 + j) * 60_000));
    }
  }
  await app.get(AgentUsageDailyService).processBatch(1000);
});

afterAll(async () => {
  delete process.env['AGENT_USAGE_DAILY_READS'];
  await app.close();
});

type Summary = Record<string, { value: number; trend_pct: number }>;

async function overviewWithReads(reads: 'true' | 'false', query: string): Promise<Summary> {
  process.env['AGENT_USAGE_DAILY_READS'] = reads;
  await clearCache();
  // fast=true: the cards are the sums of the timeseries (rollup or raw rows);
  // the full Overview replaces the message card with raw request counts.
  const res = await get(`/api/v1/overview?range=7d&fast=true${query}`).expect(200);
  return res.body.summary as Summary;
}

describe('a platform filter on the daily rollup (WP4.1)', () => {
  it.each([
    ['one platform', '&platform=hermes'],
    ['two platforms', '&platform=openclaw&platform=hermes'],
    ['no filter', ''],
  ])('%s: the rollup and the raw rows give the same cards and trends', async (_name, query) => {
    const rollup = await overviewWithReads('true', query);
    const raw = await overviewWithReads('false', query);
    for (const card of ['messages', 'tokens_today', 'cost_today']) {
      expect(rollup[card]!.value).toBeCloseTo(raw[card]!.value, 6);
      expect(rollup[card]!.trend_pct).toBeCloseTo(raw[card]!.trend_pct, 6);
    }
  });

  it('counts the keys of the platform only, in both windows', async () => {
    const hermes = await overviewWithReads('true', '&platform=hermes');
    expect(hermes['messages']!.value).toBe(4);
    // Two requests in the previous window: +100%.
    expect(hermes['messages']!.trend_pct).toBe(100);
    const claw = await overviewWithReads('true', '&platform=openclaw');
    expect(claw['messages']!.value).toBe(USERS);
  });
});

describe('a tag group-by is capped at 20 series (WP4.3)', () => {
  it('returns the 20 largest values, "__none__" and "__other__", adding up to the total', async () => {
    const res = await get('/api/v1/overview/agents/usage?range=7d&group_by=tag.user').expect(200);
    for (const metric of ['messageUsage', 'tokenUsage', 'costUsage']) {
      const series = res.body[metric] as { agents: string[] };
      expect(series.agents).toHaveLength(MAX_TAG_SERIES + 2);
      expect(series.agents).toContain('__none__');
      expect(series.agents.at(-1)).toBe('__other__');
    }
    const sums = res.body.messageUsage as {
      agents: string[];
      timeseries: Array<Record<string, number>>;
    };
    const total = (key: string) => sums.timeseries.reduce((s, row) => s + Number(row[key] ?? 0), 0);
    expect(total('__other__')).toBe(USERS - MAX_TAG_SERIES);
    expect(sums.agents.reduce((s, key) => s + total(key), 0)).toBe(USERS + 4 + 5);
  });

  it('caps the per-key chart endpoints the same way', async () => {
    const res = await get(
      '/api/v1/overview/per-agent-message-timeseries?range=7d&group_by=tag.user',
    ).expect(200);
    expect(res.body.agents).toHaveLength(MAX_TAG_SERIES + 2);
  });
});

describe('refused filters say why and count correctly (WP4.4)', () => {
  it.each([
    '/api/v1/tokens?range=7d&tag.project=website',
    '/api/v1/costs?range=7d&platform=openclaw',
    '/api/v1/errors/breakdown?range=7d&tag.team=data',
    '/api/v1/overview/per-model-timeseries?range=7d&tag.team=data',
  ])('%s names the parameters it does not take', async (path) => {
    const res = await get(path).expect(400);
    expect(res.body.message).toEqual([TAG_FILTERS_REFUSED_MESSAGE]);
    expect(JSON.stringify(res.body)).not.toContain('tag_filters');
  });

  it('GET /agents refuses a tag filter instead of listing every key', async () => {
    await clearCache();
    await get('/api/v1/agents').expect(200);
    const res = await get('/api/v1/agents?tag.project=website').expect(400);
    expect(res.body.message).toEqual([TAG_FILTERS_REFUSED_MESSAGE]);
    await get('/api/v1/agents?foo=bar').expect(400);
    const all = await get('/api/v1/agents?includePlayground=true').expect(200);
    expect(all.body.agents.length).toBeGreaterThanOrEqual(KEYS.length);
  });

  it('does not count the platform toward the 20 tag names', async () => {
    const names = Array.from({ length: MAX_TAG_FILTERS }, (_, i) => `tag.n${i}=v`).join('&');
    await get(`/api/v1/overview?range=7d&${names}&platform=openclaw`).expect(200);
    const res = await get(`/api/v1/overview?range=7d&${names}&tag.extra=v`).expect(400);
    expect(JSON.stringify(res.body)).toContain(`this one holds ${MAX_TAG_FILTERS + 1}`);
  });
});
