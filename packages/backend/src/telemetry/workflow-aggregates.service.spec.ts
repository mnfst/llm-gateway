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
}

function makeService(rows: Partial<Rows>, fail?: Error) {
  const all: Rows = {
    counts: [],
    definitions: [],
    connections: [],
    runs: [],
    steps: [],
    models: [],
    ...rows,
  };
  const query = jest.fn((sql: string) => {
    if (fail) return Promise.reject(fail);
    if (sql.includes('AS requests')) return Promise.resolve(all.counts);
    if (sql.includes('SELECT w.definition')) return Promise.resolve(all.definitions);
    if (sql.includes('FROM guardrail_connections')) return Promise.resolve(all.connections);
    if (sql.includes('WITH runs AS')) return Promise.resolve(all.runs);
    if (sql.includes("->>'model' AS model")) return Promise.resolve(all.models);
    return Promise.resolve(all.steps);
  });
  const repo = { manager: { query } } as unknown as Repository<ManifestRequest>;
  return { service: new WorkflowAggregatesService(repo), query };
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
  it('builds the whole group from the six queries', async () => {
    const { service, query } = makeService({
      counts: [{ saved: '3', enabled: '2', requests: '940' }],
      definitions: [{ definition: createMaskingWorkflow() }],
      connections: [{ id: 'c1', provider: 'presidio', model: null }],
      runs: [
        { bucket: null, is_total: true, count: '900', masked: '120', p50: 210.6, p95: '1800' },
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
    });

    await expect(service.build()).resolves.toEqual({
      workflows_saved: 3,
      workflows_enabled: 2,
      workflows_by_trait: { guard_before: 1, guard_mask: 1, guard_patterns: 1, restore: 1 },
      workflows_by_service: { builtin: 1 },
      workflows_by_decision_model: {},
      guardrail_connections_by_service: { presidio: 1 },
      workflow_requests_24h: 940,
      workflow_runs_24h: 900,
      workflow_runs_by_outcome: { model: 850, blocked: 40, other: 7, unknown: 3 },
      workflow_runs_masked_24h: 120,
      workflow_ms_p50: 211,
      workflow_ms_p95: 1800,
      workflow_step_calls: { presidio: 300, builtin: 50 },
      workflow_step_failures: { 'presidio:timeout': 6, 'presidio:http_5xx': 4 },
      workflow_step_ms_p50: { presidio: 3000, builtin: 500 },
      workflow_step_ms_p95: { presidio: 30000, builtin: 5000 },
      workflow_decision_calls_by_model: { 'typesafe-ai:jev': 12 },
    });
    expect(query).toHaveBeenCalledTimes(6);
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
      workflow_ms_p50: null,
      workflow_ms_p95: null,
      workflow_step_calls: {},
      workflow_step_failures: {},
      workflow_step_ms_p50: {},
      workflow_step_ms_p95: {},
      workflow_decision_calls_by_model: {},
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
});
