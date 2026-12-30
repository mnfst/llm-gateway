import type { Repository } from 'typeorm';
import { createMaskingWorkflow } from 'manifest-shared';
import type { ManifestRequest } from '../entities/request.entity';
import { WorkflowAggregatesService } from './workflow-aggregates.service';

interface Rows {
  counts: unknown[];
  definitions: unknown[];
  connections: unknown[];
  runs: unknown[];
  steps: unknown[];
  models: unknown[];
  verdicts: unknown[];
  reviews: unknown[];
}

function makeService(rows: Partial<Rows>, fail?: Error) {
  const all: Rows = {
    counts: [],
    definitions: [],
    connections: [],
    runs: [],
    steps: [],
    models: [],
    verdicts: [],
    reviews: [],
    ...rows,
  };
  const query = jest.fn((sql: string) => {
    if (fail) return Promise.reject(fail);
    if (sql.includes('AS requests')) return Promise.resolve(all.counts);
    if (sql.includes('SELECT w.definition')) return Promise.resolve(all.definitions);
    if (sql.includes('FROM guardrail_connections')) return Promise.resolve(all.connections);
    if (sql.includes('WITH runs AS')) return Promise.resolve(all.runs);
    if (sql.includes('AS verdict')) return Promise.resolve(all.verdicts);
    if (sql.includes('FROM workflow_reviews')) return Promise.resolve(all.reviews);
    if (sql.includes("->>'model' AS model")) return Promise.resolve(all.models);
    return Promise.resolve(all.steps);
  });
  const repo = { manager: { query } } as unknown as Repository<ManifestRequest>;
  return { service: new WorkflowAggregatesService(repo), query };
}

/** The masking template, its guardrail picked. */
function maskingWithPresidio() {
  const template = createMaskingWorkflow();
  const guardrail = { id: 'c1', provider: 'presidio', timeoutMs: 8000, onError: 'block' };
  const nodes = template.nodes.map((node) =>
    node.type === 'guard' ? { ...node, guardrail } : node,
  );
  return { ...template, nodes };
}

const step = (service: string | null, failed: string | null, count: number, total = false) => ({
  service,
  failed,
  is_total: total,
  count: String(count),
  p50: total ? count * 10 + 0.4 : null,
  p95: total ? String(count * 100) : null,
});

describe('WorkflowAggregatesService', () => {
  it('builds the whole group from the eight queries', async () => {
    const { service, query } = makeService({
      counts: [{ saved: '3', requests: '940' }],
      definitions: [{ definition: maskingWithPresidio() }],
      connections: [{ id: 'c1', provider: 'presidio', model: null }],
      runs: [
        {
          bucket: null,
          is_total: true,
          count: '900',
          masked: '120',
          files: '31',
          files_blocked: '4',
          p50: 210.6,
          p95: '1800',
        },
        { bucket: 'model', is_total: false, count: '850', masked: '120', p50: 1, p95: 1 },
        { bucket: 'blocked', is_total: false, count: '40', masked: '0', p50: 1, p95: 1 },
        { bucket: 'made-up', is_total: false, count: '7', masked: '0', p50: 1, p95: 1 },
        { bucket: null, is_total: false, count: '3', masked: '0', p50: 1, p95: 1 },
      ],
      steps: [
        step('presidio', null, 300, true),
        step('presidio', null, 290),
        step('presidio', 'timeout', 6),
        step('presidio', 'http_502', 4),
        step(null, null, 50, true),
        step(null, null, 50),
      ],
      models: [{ model: 'typesafe-ai/jev', count: '12' }],
      verdicts: [
        { type: 'guard', service: 'presidio', model: null, verdict: 'flagged', count: '120' },
        { type: 'guard', service: 'presidio', model: null, verdict: 'clean', count: '170' },
        {
          type: 'decision',
          service: 'vercel_ai_gateway',
          model: 'typesafe-ai/jev',
          verdict: 'unsure',
          count: '2',
        },
      ],
      reviews: [
        { bucket: 'approved', waiting: false, count: '1' },
        { bucket: 'pending', waiting: false, count: '1' },
        { bucket: null, waiting: true, count: '5' },
      ],
    });

    await expect(service.build()).resolves.toEqual({
      workflows_saved: 3,
      // A saved workflow runs: the two fields say the same since a workflow has no switch.
      workflows_enabled: 3,
      workflows_by_trait: { guard_before: 1, guard_mask: 1, restore: 1 },
      workflows_by_service: { presidio: 1 },
      workflows_by_decision_model: {},
      guardrail_connections_by_service: { presidio: 1 },
      workflow_requests_24h: 940,
      workflow_runs_24h: 900,
      workflow_runs_by_outcome: { model: 850, blocked: 40, other: 7, unknown: 3 },
      workflow_runs_masked_24h: 120,
      workflow_runs_with_files_24h: 31,
      workflow_runs_files_blocked_24h: 4,
      workflow_ms_p50: 211,
      workflow_ms_p95: 1800,
      // A step that named no service (a run of the patterns the gateway once had) counts as other.
      workflow_step_calls: { presidio: 300, other: 50 },
      workflow_step_failures: { 'presidio:timeout': 6, 'presidio:http_5xx': 4 },
      workflow_step_ms_p50: { presidio: 3000, other: 500 },
      workflow_step_ms_p95: { presidio: 30000, other: 5000 },
      workflow_decision_calls_by_model: { 'typesafe-ai:jev': 12 },
      workflow_step_verdicts: {
        'presidio:flagged': 120,
        'presidio:clean': 170,
        'vercel_ai_gateway:unsure': 2,
      },
      workflow_decision_verdicts_by_model: { 'typesafe-ai:jev:unsure': 2 },
      workflow_reviews_24h: { approved: 1, pending: 1 },
      workflow_reviews_pending: 5,
    });
    expect(query).toHaveBeenCalledTimes(8);
  });

  it('sends real zeros from an install that has no workflow', async () => {
    const { service } = makeService({});

    await expect(service.build()).resolves.toEqual({
      workflows_saved: 0,
      workflows_enabled: 0,
      workflows_by_trait: {},
      workflows_by_service: {},
      workflows_by_decision_model: {},
      guardrail_connections_by_service: {},
      workflow_requests_24h: 0,
      workflow_runs_24h: 0,
      workflow_runs_by_outcome: {},
      workflow_runs_masked_24h: 0,
      workflow_runs_with_files_24h: 0,
      workflow_runs_files_blocked_24h: 0,
      workflow_ms_p50: null,
      workflow_ms_p95: null,
      workflow_step_calls: {},
      workflow_step_failures: {},
      workflow_step_ms_p50: {},
      workflow_step_ms_p95: {},
      workflow_decision_calls_by_model: {},
      workflow_step_verdicts: {},
      workflow_decision_verdicts_by_model: {},
      workflow_reviews_24h: {},
      workflow_reviews_pending: 0,
    });
  });

  // Good test: a fine-tuned or private model id must never leave the install.
  it('counts the questions by model, and names only the models of the public catalogue', async () => {
    const { service } = makeService({
      models: [
        { model: 'typesafe-ai/jev', count: '40' },
        { model: 'acme/support-router-ft-2', count: '7' },
        { model: 'my-private-model', count: '2' },
        { model: null, count: '3' },
      ],
    });

    await expect(service.build()).resolves.toMatchObject({
      workflow_decision_calls_by_model: { 'typesafe-ai:jev': 40, other: 9, unknown: 3 },
    });
  });

  it('folds services the catalogue does not name into one, timed by the busiest', async () => {
    const { service } = makeService({
      steps: [
        step('old_name', null, 5, true),
        step('other_name', null, 20, true),
        step('third_name', null, 2, true),
        step('other_name', 'boom', 1),
        { ...step('presidio', null, 4, true), p50: 'not a number', p95: null },
      ],
    });

    await expect(service.build()).resolves.toMatchObject({
      workflow_step_calls: { other: 27, presidio: 4 },
      workflow_step_failures: { 'other:error': 1 },
      workflow_step_ms_p50: { other: 200 },
      workflow_step_ms_p95: { other: 2000 },
    });
  });

  it('leaves the whole group out when a query fails', async () => {
    const { service } = makeService({}, new Error('relation "agent_workflows" does not exist'));
    await expect(service.build()).resolves.toEqual({});

    const { service: other } = makeService({}, 'not an error' as unknown as Error);
    await expect(other.build()).resolves.toEqual({});
  });

  it('runs the queries one after the other, never two at once', async () => {
    let running = 0;
    let most = 0;
    const query = jest.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      return [];
    });
    const repo = { manager: { query } } as unknown as Repository<ManifestRequest>;

    await new WorkflowAggregatesService(repo).build();

    expect(query).toHaveBeenCalledTimes(8);
    expect(most).toBe(1);
  });

  it('stops at the query that fails, and still leaves the whole group out', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ saved: '3', requests: '940' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('canceling statement due to statement timeout'));
    const repo = { manager: { query } } as unknown as Repository<ManifestRequest>;

    await expect(new WorkflowAggregatesService(repo).build()).resolves.toEqual({});
    expect(query).toHaveBeenCalledTimes(4);
  });

  // Good test: `created_at` is UTC wall-clock in a `timestamp` column. Compared with
  // `NOW()`, a session in another time zone would read a window shifted by its offset.
  it('reads the runs and the reviews of the last 24 hours of UTC, the column compared as it is', async () => {
    const { service, query } = makeService({});
    await service.build();
    const sqls = query.mock.calls.map(([sql]) => sql);
    const onRuns = sqls.filter((sql) => sql.includes('workflow_runs'));
    expect(onRuns).toHaveLength(4);
    for (const sql of onRuns) {
      expect(sql).toContain(
        `WHERE wr.created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '24 hours'`,
      );
    }
    expect(sqls.find((sql) => sql.includes('workflow_reviews'))).toContain(
      `WHERE wv.created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '24 hours'`,
    );
  });
});
