/**
 * Dollars and tokens are never added together: an attempt served by a
 * subscription or a local model may carry a cost, and no total in dollars
 * counts it. One paid attempt costs $1.25; the others carry amounts large
 * enough to show in any total they would slip into.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { toLocalSqlTimestamp } from '../src/common/utils/postgres-sql';
import { LimitConsumptionQueries } from '../src/notifications/services/limit-consumption-queries';
import { PayloadBuilderService } from '../src/telemetry/payload-builder.service';
import {
  createTestApp,
  TEST_AGENT_ID,
  TEST_API_KEY,
  TEST_OTLP_KEY,
  TEST_TENANT_ID,
} from './helpers';

const PAID = 1.25;
let app: INestApplication;
let ds: DataSource;

async function insert(table: string, row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  await ds.query(
    `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
    Object.values(row),
  );
}

async function attempt(id: string, over: Record<string, unknown>): Promise<void> {
  const timestamp = toLocalSqlTimestamp(new Date());
  const shared = {
    tenant_id: TEST_TENANT_ID,
    agent_id: TEST_AGENT_ID,
    agent_name: 'test-agent',
    timestamp,
    status: 'success',
    tags: JSON.stringify({ project: 'atlas' }),
  };
  await insert('requests', { id: `r-${id}`, ...shared });
  await insert('agent_messages', {
    id,
    request_id: `r-${id}`,
    ...shared,
    input_tokens: 10,
    output_tokens: 5,
    ...over,
  });
}

/** Every number the answer gives for a cost, wherever it is. */
function costs(value: unknown, isCost = false): number[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap((item) => costs(item, isCost));
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) =>
      costs(item, isCost || /cost|test-agent|openai|gpt-4o|copilot|llama/i.test(key)),
    );
  }
  const number = Number(value);
  return isCost && Number.isFinite(number) && typeof value !== 'boolean' ? [number] : [];
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  for (const [id, auth_type] of [
    ['paid-key', 'api_key'],
    ['plan', 'subscription'],
  ]) {
    await insert('tenant_providers', {
      id,
      tenant_id: TEST_TENANT_ID,
      provider: 'openai',
      auth_type,
      label: 'Default',
      is_active: true,
    });
  }
  const served = (auth_type: string, tenant_provider_id: string | null, provider = 'openai') => ({
    auth_type,
    tenant_provider_id,
    provider,
    model: provider === 'openai' ? 'gpt-4o' : 'llama',
  });
  await attempt('a-paid', { ...served('api_key', 'paid-key'), cost_usd: PAID });
  await attempt('a-plan', { ...served('subscription', 'plan'), cost_usd: 500 });
  await attempt('a-local', { ...served('local', null, 'ollama'), cost_usd: 700 });
  await attempt('a-unknown', { ...served('api_key', 'paid-key'), cost_usd: null });
}, 60_000);

afterAll(async () => {
  await app.close();
});

const get = (path: string) =>
  request(app.getHttpServer()).get(`/api/v1/${path}`).set('x-api-key', TEST_API_KEY).expect(200);

describe('Totals in dollars', () => {
  it.each([
    'overview?range=24h',
    'overview/details?range=24h',
    'overview/model-usage?range=24h',
    'overview/per-agent-cost-timeseries?range=24h',
    'overview/per-provider-cost-timeseries?range=24h&agent_name=test-agent',
    'overview/per-model-cost-timeseries?range=24h&agent_name=test-agent',
    'overview/agents/usage?range=24h',
    'overview/providers/usage?range=24h&agent_name=test-agent',
    'costs?range=24h',
    'costs?range=7d',
    'agents',
    'messages?range=24h',
    'provider-analytics/per-agent-cost-timeseries?range=24h',
    'provider-analytics/connection-detail?connection_id=paid-key',
    'providers/usage',
    'models/usage',
  ])('%s counts the paid attempt only', async (path) => {
    const found = costs((await get(path)).body);
    expect(found).toContain(PAID);
    expect(Math.max(...found)).toBeLessThan(500);
  });

  it('shows a plan attempt, a local one and an unpriced one without a dollar amount', async () => {
    const { body } = await get('messages?range=24h');
    const cost = Object.fromEntries(
      (body.items as { id: string; cost: number | null }[]).map((item) => [item.id, item.cost]),
    );
    expect(cost).toMatchObject({ 'r-a-plan': null, 'r-a-local': null, 'r-a-unknown': null });
    const detail = await get('messages/r-a-plan/details');
    expect(detail.body.message.cost_usd).toBeNull();
  });

  it('says a request refused before any provider cost nothing', async () => {
    const id = randomUUID();
    await insert('requests', {
      id,
      tenant_id: TEST_TENANT_ID,
      agent_id: TEST_AGENT_ID,
      agent_name: 'refused',
      timestamp: toLocalSqlTimestamp(new Date()),
      status: 'error',
    });
    const { body } = await get('messages?range=24h&status=errors');
    const row = (body.items as { id: string; cost: number | null }[]).find((r) => r.id === id);
    expect(Number(row!.cost)).toBe(0);
    expect(row!.cost).not.toBeNull();
  });

  it('answers an agent the same way', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/v1/agent/costs?range=24h')
      .set('authorization', `Bearer ${TEST_OTLP_KEY}`)
      .expect(200);
    const found = costs(body);
    expect(found).toContain(PAID);
    expect(Math.max(...found)).toBeLessThan(500);
  });

  it('follows the same rule for limits, tag limits and telemetry', async () => {
    const period = ['2000-01-01T00:00:00', '2999-01-01T00:00:00'] as const;
    const limits = app.get(LimitConsumptionQueries, { strict: false });
    expect(await limits.getConsumption(TEST_TENANT_ID, 'test-agent', 'cost', ...period)).toBe(PAID);
    expect(
      await limits.getTagConsumption(TEST_TENANT_ID, 'project', 'atlas', 'cost', ...period),
    ).toBe(PAID);
    // Tokens of a plan still count.
    expect(await limits.getConsumption(TEST_TENANT_ID, 'test-agent', 'tokens', ...period)).toBe(60);

    const report = await app
      .get(PayloadBuilderService, { strict: false })
      .build('install', '1.0.0');
    expect(report.cost_usd_total).toBe(PAID);
    expect(report.cost_usd_by_provider).toMatchObject({ openai: PAID });
  });
});
