/**
 * How a request concluded (success / healed / fallback / error), against a real
 * database. The outcome queries look the terminal attempt up only for requests
 * that have a fallback attempt; the attributed reduction (reached here with an
 * empty `connection` scope) joins every attempt. Both must count the same rows.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { v4 as uuid } from 'uuid';
import request from 'supertest';
import type { TagFilters } from 'manifest-shared';
import { RequestVolumeService } from '../src/analytics/services/request-volume.service';
import { formatLocalIso } from '../src/common/utils/postgres-sql';
import { createTestApp, TEST_API_KEY, TEST_TENANT_ID } from './helpers';

jest.setTimeout(60_000);

type Outcome = 'success' | 'healed' | 'fallback' | 'error';

interface Attempt {
  status: string | null;
  from?: string;
  /** Seconds after the request. */
  after?: number;
  superseded?: boolean;
  role?: string;
  id?: string;
}

interface Case {
  name: string;
  status?: string | null;
  autofix?: string;
  attempts: Attempt[];
  /** null: the request is not counted. */
  expected: Outcome | null;
}

const PRIMARY_FAILED: Attempt = { status: 'fallback_error', superseded: true };

const CASES: Case[] = [
  { name: 'plain success', attempts: [{ status: 'ok' }], expected: 'success' },
  {
    name: 'fallback after a failed primary',
    attempts: [PRIMARY_FAILED, { status: 'success', from: 'gpt-4o', after: 2 }],
    expected: 'fallback',
  },
  {
    name: 'fallback found on the second hop',
    attempts: [
      PRIMARY_FAILED,
      { status: 'fallback_error', from: 'gpt-4o', superseded: true, after: 1 },
      { status: 'ok', from: 'gpt-4o', after: 2 },
    ],
    expected: 'fallback',
  },
  {
    name: 'several successes, the latest is not a fallback',
    attempts: [
      { status: 'ok', from: 'gpt-4o', after: 1 },
      { status: 'ok', after: 2 },
    ],
    expected: 'success',
  },
  {
    name: 'several successes, the latest is a fallback',
    attempts: [
      { status: 'ok', after: 1 },
      { status: 'ok', from: 'gpt-4o', after: 2 },
    ],
    expected: 'fallback',
  },
  {
    name: 'a superseded success still ranks as a success',
    attempts: [
      { status: 'ok', after: 1 },
      { status: 'ok', from: 'gpt-4o', superseded: true, after: 2 },
    ],
    expected: 'fallback',
  },
  {
    name: 'a failed fallback after the success',
    attempts: [
      { status: 'ok', after: 1 },
      { status: 'error', from: 'gpt-4o', after: 2 },
    ],
    expected: 'success',
  },
  {
    name: 'same start time: the highest id wins',
    attempts: [
      { status: 'ok', from: 'gpt-4o', id: 'tie-a' },
      { status: 'ok', id: 'tie-b' },
    ],
    expected: 'success',
  },
  {
    name: 'fallback, then healed',
    autofix: 'retry_succeeded',
    attempts: [PRIMARY_FAILED, { status: 'ok', from: 'gpt-4o', role: 'retry', after: 2 }],
    expected: 'healed',
  },
  {
    name: 'failed heal, then fallback',
    autofix: 'retry_failed',
    attempts: [PRIMARY_FAILED, { status: 'ok', from: 'gpt-4o', after: 2 }],
    expected: 'fallback',
  },
  {
    name: 'every fallback failed',
    status: 'failed',
    attempts: [PRIMARY_FAILED, { status: 'error', from: 'gpt-4o', after: 2 }],
    expected: 'error',
  },
  { name: 'rejected before any attempt', status: 'failed', attempts: [], expected: 'error' },
  { name: 'success without an attempt row', attempts: [], expected: 'success' },
  {
    name: 'success whose only attempt is a failed fallback',
    attempts: [{ status: 'error', from: 'gpt-4o' }],
    expected: 'fallback',
  },
  {
    name: 'legacy NULL statuses',
    status: null,
    attempts: [PRIMARY_FAILED, { status: null, from: 'gpt-4o', after: 2 }],
    expected: 'fallback',
  },
  {
    name: 'fallback stamped just before its request',
    attempts: [{ status: 'ok', from: 'gpt-4o', after: -1 }],
    expected: 'fallback',
  },
  {
    name: 'in flight',
    status: 'pending',
    attempts: [{ status: 'ok', from: 'gpt-4o' }],
    expected: null,
  },
  { name: 'cancelled', status: 'cancelled', attempts: [{ status: 'cancelled' }], expected: null },
];

const UNLINKED: Array<{ attempt: Attempt; expected: Outcome | null }> = [
  { attempt: { status: 'ok' }, expected: 'success' },
  { attempt: { status: null, from: 'gpt-4o' }, expected: 'fallback' },
  { attempt: { status: 'ok', from: 'gpt-4o', role: 'retry' }, expected: 'healed' },
  { attempt: { status: 'fallback_error', from: 'gpt-4o' }, expected: 'error' },
  { attempt: { status: 'pending' }, expected: null },
];

let app: INestApplication;
let ds: DataSource;
let volume: RequestVolumeService;
const agentIds: Record<string, string> = {};

const HOUR = 3_600_000;

interface Target {
  tenantId?: string;
  agentId?: string | null;
  agentName: string;
  tags?: Record<string, string>;
}

async function insertAttempt(
  requestId: string | null,
  at: number,
  attempt: Attempt,
  target: Target,
): Promise<void> {
  await ds.query(
    `INSERT INTO agent_messages (id, request_id, tenant_id, agent_id, agent_name, timestamp, status,
       superseded, fallback_from_model, autofix_role, model, provider, auth_type, tags)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'gpt-4o-mini','openai','api_key',$11::jsonb)`,
    [
      attempt.id ?? uuid(),
      requestId,
      target.tenantId ?? TEST_TENANT_ID,
      target.agentId === undefined ? agentIds[target.agentName] : target.agentId,
      target.agentName,
      new Date(at + (attempt.after ?? 0) * 1000),
      attempt.status,
      attempt.superseded ?? false,
      attempt.from ?? null,
      attempt.role ?? null,
      JSON.stringify(target.tags ?? {}),
    ],
  );
}

async function insertRequest(
  at: number,
  row: Pick<Case, 'status' | 'autofix' | 'attempts'>,
  target: Target,
): Promise<void> {
  const requestId = uuid();
  await ds.query(
    `INSERT INTO requests (id, tenant_id, agent_id, agent_name, timestamp, status, autofix_status, tags)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
    [
      requestId,
      target.tenantId ?? TEST_TENANT_ID,
      target.agentId === undefined ? agentIds[target.agentName] : target.agentId,
      target.agentName,
      new Date(at),
      row.status === undefined ? 'success' : row.status,
      row.autofix ?? null,
      JSON.stringify(target.tags ?? {}),
    ],
  );
  for (const attempt of row.attempts) await insertAttempt(requestId, at, attempt, target);
}

const EMPTY = { total: 0, success: 0, healed: 0, fallback: 0, error: 0 };

function tally(outcomes: Array<Outcome | null>): typeof EMPTY {
  const counts = { ...EMPTY };
  for (const outcome of outcomes) {
    if (!outcome) continue;
    counts[outcome] += 1;
    counts.total += 1;
  }
  return counts;
}

const EXPECTED = tally([...CASES, ...UNLINKED].map((row) => row.expected));

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  volume = app.get(RequestVolumeService, { strict: false });
  // Legacy rows predate the status column's NOT NULL.
  await ds.query(`ALTER TABLE requests ALTER COLUMN status DROP NOT NULL`);
  await ds.query(`ALTER TABLE agent_messages ALTER COLUMN status DROP NOT NULL`);

  const agents = [
    { name: 'cases', platform: 'openclaw' },
    { name: 'pairs', platform: 'hermes' },
    { name: 'edge', platform: null },
    { name: 'Playground', platform: null, playground: true },
  ];
  for (const { name, platform, playground } of agents) {
    agentIds[name] = uuid();
    await ds.query(
      `INSERT INTO agents (id, tenant_id, name, is_playground, agent_platform) VALUES ($1,$2,$3,$4,$5)`,
      [agentIds[name], TEST_TENANT_ID, name, playground ?? false, platform],
    );
  }
  await ds.query(`INSERT INTO tenants (id, name) VALUES ('other-tenant', 'other-tenant')`);

  const now = Date.now();
  const cases: Target = { agentName: 'cases', tags: { team: 'growth' } };
  for (const row of CASES) await insertRequest(now - 2 * HOUR, row, cases);
  for (const { attempt } of UNLINKED) await insertAttempt(null, now - 2 * HOUR, attempt, cases);

  // Never counted: the Playground, by id and by name, and another tenant.
  const fallback = CASES[1]!;
  await insertRequest(now - 2 * HOUR, fallback, { agentName: 'Playground' });
  await insertRequest(now - 2 * HOUR, fallback, { agentName: 'Playground', agentId: null });
  await insertRequest(now - 2 * HOUR, fallback, {
    agentName: 'cases',
    agentId: null,
    tenantId: 'other-tenant',
  });

  // Every ordered pair of attempt shapes, under a successful request.
  const shapes = ['ok', null, 'error', 'fallback_error', 'pending'].flatMap((status) =>
    [undefined, 'gpt-4o'].flatMap((from) =>
      [false, true].map((superseded): Attempt => ({ status, from, superseded })),
    ),
  );
  for (const [i, first] of shapes.entries()) {
    for (const [j, second] of shapes.entries()) {
      const target: Target = { agentName: 'pairs', tags: j % 2 ? { team: 'growth' } : {} };
      const row = { attempts: [first, { ...second, after: (i + j) % 3 }] };
      // On the half hour, so no row sits on the edge of the 24h window: two
      // queries a second apart would disagree about it.
      await insertRequest(now - (3.5 + ((i + j) % 40)) * HOUR, row, target);
    }
  }
});

afterAll(async () => {
  await app.close();
});

const scope = (name: string) => ({
  tenantId: TEST_TENANT_ID,
  agentName: name,
  agentId: agentIds[name]!,
});

describe('request outcomes', () => {
  it('counts each request once, by how it concluded', async () => {
    const { current, previous } = await volume.getDispositionTotalsForWindows({
      tenantId: TEST_TENANT_ID,
      from: formatLocalIso(new Date(Date.now() - 48 * HOUR)),
      splitAt: formatLocalIso(new Date(Date.now() - 24 * HOUR)),
      agentScope: scope('cases'),
    });
    expect(current).toEqual(EXPECTED);
    expect(previous).toEqual(EMPTY);
  });

  it.each(CASES.map((row) => [row.name, row] as const))('%s', async (_name, row) => {
    const at = Math.floor(Date.now() / 1000) * 1000 - 400 * 24 * HOUR;
    await ds.query(`DELETE FROM requests WHERE agent_name = 'edge'`);
    await ds.query(`DELETE FROM agent_messages WHERE agent_name = 'edge'`);
    // Fresh ids for this copy, in the same order.
    const attempts = row.attempts.map((a) => ({ ...a, id: a.id && `${a.id}-edge` }));
    await insertRequest(at, { ...row, attempts }, { agentName: 'edge' });
    // The window closes right after the request: attempts that start later
    // still decide its outcome.
    const { current } = await volume.getDispositionTotalsForWindows({
      tenantId: TEST_TENANT_ID,
      from: formatLocalIso(new Date(at)),
      splitAt: formatLocalIso(new Date(at)),
      to: formatLocalIso(new Date(at + 1000)),
    });
    expect(current).toEqual(tally([row.expected]));
  });

  it.each<[string, { agent?: string; tagFilters?: TagFilters; failedOnly?: boolean }]>([
    ['unscoped', {}],
    ['one key', { agent: 'pairs' }],
    ['a tag', { tagFilters: { team: 'growth' } }],
    ['a platform', { tagFilters: { '@platform': ['hermes'] } }],
    ['failures only', { failedOnly: true }],
  ])('matches the attributed reduction: %s', async (_name, { agent, ...filters }) => {
    for (const [range, hourly] of [
      ['24h', true],
      ['7d', false],
    ] as const) {
      const params = {
        tenantId: TEST_TENANT_ID,
        range,
        hourly,
        agentScope: agent ? scope(agent) : undefined,
        ...filters,
      };
      const byKey = (rows: Array<{ bucket: string; dim: string | null; count: string }>) =>
        rows.map((r) => `${r.bucket} ${r.dim} ${r.count}`).sort();
      const outcomes = byKey(await volume.getDispositionTimeseries(params));
      const attributed = byKey(
        await volume.getDispositionTimeseries({ ...params, connection: {} }),
      );
      expect(outcomes.length).toBeGreaterThan(0);
      expect(outcomes).toEqual(attributed);
    }
  });

  it('serves the same counts to every Overview widget', async () => {
    const get = async (path: string) =>
      (await request(app.getHttpServer()).get(path).set('x-api-key', TEST_API_KEY).expect(200))
        .body;
    const stats = await get('/api/v1/overview/autofix-stats?range=24h');
    const perAgent = await get('/api/v1/overview/autofix-per-agent?range=24h');
    const series = await get('/api/v1/overview/autofix-timeseries?range=24h&by=disposition');
    const usage = await get('/api/v1/overview/agents/usage?range=24h');

    const rows: Array<Record<string, number | string>> = perAgent.agents ?? perAgent;
    const cases = rows.find((row) => row.agent_name === 'cases');
    expect(cases).toMatchObject({
      requests: EXPECTED.total,
      failed: EXPECTED.error,
      autofixed: EXPECTED.healed,
      fallback_saves: EXPECTED.fallback,
      succeeded: EXPECTED.total - EXPECTED.error,
    });
    expect(rows.map((row) => row.agent_name).sort()).toEqual(['cases', 'pairs']);

    const sum = (field: string) => rows.reduce((n, row) => n + Number(row[field]), 0);
    expect(stats.total_requests.value).toBe(sum('requests'));
    expect(stats.fallback_saves.value).toBe(sum('fallback_saves'));
    const fallbackKey = series.keys.indexOf('fallback');
    expect(
      series.buckets.reduce((n: number, b: { counts: number[] }) => n + b.counts[fallbackKey]!, 0),
    ).toBe(sum('fallback_saves'));
    const messages: Array<Record<string, number>> = usage.messageUsage.timeseries;
    expect(messages.reduce((n, row) => n + Number(row['cases'] ?? 0), 0)).toBe(EXPECTED.total);
    expect(messages.reduce((n, row) => n + Number(row['pairs'] ?? 0), 0)).toBe(
      sum('requests') - EXPECTED.total,
    );
  });
});
