/**
 * Analytics by label (Spec 01, sprint S4), against a real database: the
 * label.<name>=<value> filters (C9, C14), group_by=label.<name> with its
 * "__none__" series (F12), and the spec's "Mixing" example (F13, S4-M1).
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';

jest.setTimeout(30_000);

let app: INestApplication;
let ds: DataSource;

const api = () => request(app.getHttpServer());
const get = (path: string) => api().get(path).set('x-api-key', TEST_API_KEY);

/** The three keys of the spec's "Mixing" example. */
const KEYS = [
  { name: 'maya', labels: { user: 'maya', team: 'backend' }, requests: 12 },
  { name: 'support-bot', labels: { agent: 'support-bot', team: 'support' }, requests: 10 },
  { name: 'data-team', labels: { team: 'data' }, requests: 8 },
] as const;
const TOTAL_REQUESTS = KEYS.reduce((sum, key) => sum + key.requests, 0);

interface Expected {
  requests: number;
  tokens: number;
  cost: number;
}
const expectedByKey = new Map<string, Expected>();
const total: Expected = { requests: 0, tokens: 0, cost: 0 };
const requestIds: string[] = [];

/** Timestamp `minutesAgo` minutes before now, in the column format. */
function at(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000)
    .toISOString()
    .replace('T', ' ')
    .replace('Z', '')
    .slice(0, 19);
}

async function insertRequest(
  agentId: string,
  agentName: string,
  labels: Record<string, string>,
  index: number,
): Promise<{ tokens: number; cost: number }> {
  const requestId = uuid();
  const timestamp = at(5 + index * 7);
  const input = 100 + index * 13;
  const output = 40 + index * 7;
  const cost = Number((0.000731 * (index + 1)).toFixed(6));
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
  requestIds.push(requestId);
  return { tokens: input + output, cost };
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  let index = 0;
  for (const key of KEYS) {
    await api()
      .post('/api/v1/agents')
      .set('x-api-key', TEST_API_KEY)
      .send({ name: key.name, labels: key.labels })
      .expect(201);
    const [{ id }] = (await ds.query(
      `SELECT id FROM agents WHERE tenant_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [TEST_TENANT_ID, key.name],
    )) as Array<{ id: string }>;
    const sums: Expected = { requests: 0, tokens: 0, cost: 0 };
    for (let i = 0; i < key.requests; i++) {
      const { tokens, cost } = await insertRequest(id, key.name, key.labels, index++);
      sums.requests += 1;
      sums.tokens += tokens;
      sums.cost += cost;
    }
    expectedByKey.set(key.name, sums);
    total.requests += sums.requests;
    total.tokens += sums.tokens;
    total.cost += sums.cost;
  }
});

afterAll(async () => {
  await app.close();
});

type Series = { agents: string[]; timeseries: Array<Record<string, number | string>> };

/** The sum of every series, per series key, over all buckets. */
function sumBySeries(series: Series): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const key of series.agents) {
    sums[key] = series.timeseries.reduce((sum, row) => sum + Number(row[key] ?? 0), 0);
  }
  return sums;
}

const sumAll = (sums: Record<string, number>) =>
  Object.values(sums).reduce((sum, value) => sum + value, 0);

describe('S4-M1: the "Mixing" example, grouped by label', () => {
  it('the overall totals are the 30 requests', async () => {
    const res = await get('/api/v1/overview?range=7d').expect(200);
    expect(TOTAL_REQUESTS).toBe(30);
    expect(res.body.summary.messages.value).toBe(total.requests);
    expect(res.body.summary.tokens_today.value).toBe(total.tokens);
    expect(res.body.summary.cost_today.value.toFixed(6)).toBe(total.cost.toFixed(6));
  });

  it('"By team" series add up to the total for requests, tokens and cost', async () => {
    const res = await get('/api/v1/overview/agents/usage?range=7d&group_by=label.team').expect(200);
    const requests = sumBySeries(res.body.messageUsage);
    const tokens = sumBySeries(res.body.tokenUsage);
    const cost = sumBySeries(res.body.costUsage);
    expect(Object.keys(requests).sort()).toEqual(['backend', 'data', 'support']);
    expect(requests).toEqual({ backend: 12, support: 10, data: 8 });
    expect(sumAll(requests)).toBe(total.requests);
    expect(sumAll(tokens)).toBe(total.tokens);
    expect(sumAll(cost).toFixed(6)).toBe(total.cost.toFixed(6));
    expect(tokens['backend']).toBe(expectedByKey.get('maya')!.tokens);
  });

  it('"By user" holds maya and "no label", and adds up to the same total', async () => {
    const res = await get('/api/v1/overview/agents/usage?range=7d&group_by=label.user').expect(200);
    const requests = sumBySeries(res.body.messageUsage);
    const tokens = sumBySeries(res.body.tokenUsage);
    const cost = sumBySeries(res.body.costUsage);
    expect(res.body.messageUsage.agents).toEqual(['__none__', 'maya']);
    expect(requests).toEqual({ maya: 12, __none__: 18 });
    expect(sumAll(tokens)).toBe(total.tokens);
    expect(sumAll(cost).toFixed(6)).toBe(total.cost.toFixed(6));
  });

  it('the per-key chart endpoints group by label the same way', async () => {
    const [tokens, messages, cost] = await Promise.all([
      get('/api/v1/overview/per-agent-timeseries?range=7d&group_by=label.team').expect(200),
      get('/api/v1/overview/per-agent-message-timeseries?range=7d&group_by=label.team').expect(200),
      get('/api/v1/overview/per-agent-cost-timeseries?range=7d&group_by=label.team').expect(200),
    ]);
    expect(sumAll(sumBySeries(tokens.body))).toBe(total.tokens);
    expect(sumBySeries(messages.body)).toEqual({ backend: 12, support: 10, data: 8 });
    expect(sumAll(sumBySeries(cost.body)).toFixed(6)).toBe(total.cost.toFixed(6));
  });

  it('group_by=key keeps the key series', async () => {
    const res = await get('/api/v1/overview/agents/usage?range=7d&group_by=key').expect(200);
    expect(sumBySeries(res.body.messageUsage)).toEqual({
      maya: 12,
      'support-bot': 10,
      'data-team': 8,
    });
  });
});

describe('label filters (C9)', () => {
  it('filters the overview to the requests that carry the pair', async () => {
    const res = await get('/api/v1/overview?range=7d&label.team=backend').expect(200);
    const maya = expectedByKey.get('maya')!;
    expect(res.body.summary.messages.value).toBe(maya.requests);
    expect(res.body.summary.tokens_today.value).toBe(maya.tokens);
    expect(res.body.summary.cost_today.value.toFixed(6)).toBe(maya.cost.toFixed(6));
    expect(res.body.has_data).toBe(true);
  });

  it('combines several filters with AND', async () => {
    const both = await get('/api/v1/overview?range=7d&label.team=backend&label.user=maya').expect(
      200,
    );
    expect(both.body.summary.messages.value).toBe(12);
    const none = await get('/api/v1/overview?range=7d&label.team=support&label.user=maya').expect(
      200,
    );
    expect(none.body.summary.messages.value).toBe(0);
    expect(none.body.summary.tokens_today.value).toBe(0);
    // has_data is about the account, not the filter: the page shows empty charts.
    expect(none.body.has_data).toBe(true);
  });

  it('filters the fast overview, model usage and details', async () => {
    const fast = await get('/api/v1/overview?range=7d&fast=true&label.team=data').expect(200);
    expect(fast.body.summary.messages.value).toBe(8);
    const models = await get('/api/v1/overview/model-usage?range=7d&label.team=data').expect(200);
    expect(models.body[0].tokens).toBe(expectedByKey.get('data-team')!.tokens);
    const details = await get('/api/v1/overview/details?range=7d&label.team=data').expect(200);
    expect(details.body.request_reliability.total).toBe(8);
    expect(details.body.recent_activity).toHaveLength(5);
    for (const row of details.body.recent_activity) expect(row.labels).toEqual({ team: 'data' });
  });

  it('filters a key overview', async () => {
    const res = await get('/api/v1/overview?range=7d&agent_name=maya&label.user=maya').expect(200);
    expect(res.body.summary.messages.value).toBe(12);
    const other = await get('/api/v1/overview?range=7d&agent_name=maya&label.team=data').expect(
      200,
    );
    expect(other.body.summary.messages.value).toBe(0);
  });

  it('filters the per-key charts and their label grouping together', async () => {
    const res = await get(
      '/api/v1/overview/agents/usage?range=7d&group_by=label.user&label.team=backend',
    ).expect(200);
    expect(sumBySeries(res.body.messageUsage)).toEqual({ maya: 12 });
  });

  it('filters the provider charts and the Autofix panels', async () => {
    const usage = await get('/api/v1/overview/providers/usage?range=7d&label.team=support').expect(
      200,
    );
    expect(sumAll(sumBySeries(usage.body.tokenUsage))).toBe(
      expectedByKey.get('support-bot')!.tokens,
    );
    const perProvider = await get(
      '/api/v1/overview/per-provider-message-timeseries?range=7d&agent_name=support-bot&label.team=support',
    ).expect(200);
    expect(sumAll(sumBySeries(perProvider.body))).toBe(10);
    const stats = await get('/api/v1/overview/autofix-stats?range=7d&label.team=support').expect(
      200,
    );
    expect(stats.body).toBeDefined();
    const perAgent = await get(
      '/api/v1/overview/autofix-per-agent?range=7d&label.team=data',
    ).expect(200);
    expect(perAgent.body).toEqual([
      expect.objectContaining({ agent_name: 'data-team', requests: 8 }),
    ]);
  });
});

describe('Requests log (C9: GET /messages takes the filter)', () => {
  it('lists only the requests that carry the pair, each with its labels', async () => {
    const res = await get('/api/v1/messages?range=7d&label.team=support&limit=50').expect(200);
    expect(res.body.total_count).toBe(10);
    expect(res.body.items).toHaveLength(10);
    for (const item of res.body.items) {
      expect(item.labels).toEqual({ agent: 'support-bot', team: 'support' });
    }
  });

  it('offers the label names and values of the range as filter options', async () => {
    const res = await get('/api/v1/messages/filter-options?range=7d').expect(200);
    expect(res.body.labels).toEqual([
      { name: 'agent', values: ['support-bot'] },
      { name: 'team', values: expect.arrayContaining(['backend', 'support', 'data']) },
      { name: 'user', values: ['maya'] },
    ]);
  });

  it('narrows the other names by the active filters, never the filtered name (S4-D2)', async () => {
    const res = await get('/api/v1/messages/filter-options?range=7d&label.team=backend').expect(
      200,
    );
    const byName = Object.fromEntries(
      (res.body.labels as Array<{ name: string; values: string[] }>).map((o) => [o.name, o.values]),
    );
    expect(byName['team']).toHaveLength(3);
    expect(byName['user']).toEqual(['maya']);
    expect(byName['agent']).toBeUndefined();
  });

  it('returns the request labels in the details', async () => {
    const res = await get(`/api/v1/messages/${requestIds[0]}/details`).expect(200);
    expect(res.body.message.labels).toEqual({ user: 'maya', team: 'backend' });
    expect(res.body.message.agent_name).toBe('maya');
  });
});

describe('query parser (C14, S4-M2)', () => {
  it('still refuses every other unknown parameter', async () => {
    const res = await get('/api/v1/overview?range=7d&foo=bar').expect(400);
    expect(JSON.stringify(res.body)).toContain('foo');
  });

  it('refuses a label filter on an endpoint that does not take one', async () => {
    await get('/api/v1/overview/per-model-timeseries?range=7d&label.team=data').expect(400);
  });

  it('refuses a malformed filter and says what is wrong', async () => {
    const upper = await get('/api/v1/overview?range=7d&label.Team=data').expect(400);
    expect(JSON.stringify(upper.body)).toContain('uppercase');
    await get('/api/v1/overview?range=7d&label.team=a&label.team=b').expect(400);
    await get('/api/v1/overview?range=7d&label.team=').expect(400);
    await get('/api/v1/overview?range=7d&label.__proto__=x').expect(400);
    await get('/api/v1/overview?range=7d&label_filters=x').expect(400);
  });

  it('refuses a group_by outside key and label.<name>', async () => {
    await get('/api/v1/overview/agents/usage?range=7d&group_by=label.Team').expect(400);
    await get('/api/v1/overview/agents/usage?range=7d&group_by=provider').expect(400);
    await get('/api/v1/overview?range=7d&group_by=key').expect(400);
  });

  it('leaves the provider analytics parameter "label" (no dot) as it was (S4-M2)', async () => {
    const res = await get(
      '/api/v1/provider-analytics/per-agent-message-timeseries?auth_type=api_key&provider=openai&range=7d&label=Default',
    ).expect(200);
    // Every seeded attempt has no connection name, which reads as Default.
    expect(sumAll(sumBySeries(res.body))).toBe(TOTAL_REQUESTS);
    const other = await get(
      '/api/v1/provider-analytics/per-agent-message-timeseries?auth_type=api_key&provider=openai&range=7d&label=Work',
    ).expect(200);
    expect(sumAll(sumBySeries(other.body))).toBe(0);
  });

  it('matches a percent-encoded value', async () => {
    const res = await get('/api/v1/overview?range=7d&label.team=b%61ckend').expect(200);
    expect(res.body.summary.messages.value).toBe(12);
  });
});
