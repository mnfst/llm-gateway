import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ManifestRequest } from '../entities/request.entity';
import { bucketsToRecord, type BucketRow } from './buckets';
import type { TelemetryWorkflowFields } from './dto/telemetry-payload';
import {
  connectionsByService,
  decisionModelKey,
  failureClass,
  serviceKey,
  shapeWorkflows,
  type ConnectionRow,
  type WorkflowShapeRow,
} from './workflow-shape';
import {
  GUARD_SAW_FILES,
  REVIEWS_SQL,
  RUN_WINDOW,
  STEPS_OF_RUN,
  STOPPED_FOR_FILES,
  VERDICTS_SQL,
  reviewFields,
  verdictFields,
  type ReviewRow,
  type VerdictRow,
} from './workflow-verdict-aggregates';

const LIVE_AGENT = `a.deleted_at IS NULL AND a.is_playground = false`;
const OUTCOMES: ReadonlySet<string> = new Set(['model', 'blocked', 'review', 'error']);
/** Definitions read to describe the workflows; the two counts above them are exact. */
const DEFINITIONS_READ = 2000;

const COUNTS_SQL = `
  SELECT
    (SELECT COUNT(*) FROM agent_workflows w JOIN agents a ON a.id = w.agent_id
      WHERE ${LIVE_AGENT}) AS saved,
    (SELECT COUNT(*) FROM agent_workflows w JOIN agents a ON a.id = w.agent_id
      WHERE ${LIVE_AGENT} AND w.enabled) AS enabled,
    (SELECT COUNT(*) FROM requests r JOIN agent_workflows w ON w.agent_id = r.agent_id
      WHERE w.enabled AND r.timestamp >= NOW() - INTERVAL '24 hours') AS requests`;

const DEFINITIONS_SQL = `
  SELECT w.definition
  FROM agent_workflows w JOIN agents a ON a.id = w.agent_id
  WHERE ${LIVE_AGENT} AND w.enabled
  LIMIT ${DEFINITIONS_READ}`;

/** `model` is a setting of the connection, never its name, its endpoint or its key. */
const CONNECTIONS_SQL = `
  SELECT c.id, c.provider, c.settings->>'model' AS model
  FROM guardrail_connections c`;

/**
 * Runs of the window: how they ended, the time their steps took, and whether
 * a guard step met a file it cannot read. The row with `is_total` is the
 * whole window, the others one outcome each.
 */
const RUNS_SQL = `
  WITH runs AS (
    SELECT wr.result->>'outcome' AS outcome,
           COALESCE((wr.result->>'masked')::numeric, 0) AS masked,
           (SELECT SUM((s->>'durationMs')::numeric) FROM ${STEPS_OF_RUN} s
             WHERE s->>'type' <> 'inference') AS step_ms,
           EXISTS (SELECT 1 FROM ${STEPS_OF_RUN} s WHERE ${GUARD_SAW_FILES}) AS files,
           EXISTS (SELECT 1 FROM ${STEPS_OF_RUN} s
             WHERE ${GUARD_SAW_FILES} AND ${STOPPED_FOR_FILES}) AS files_blocked
    FROM workflow_runs wr
    WHERE ${RUN_WINDOW}
  )
  SELECT outcome AS bucket, GROUPING(outcome) = 1 AS is_total, COUNT(*) AS count,
         COUNT(*) FILTER (WHERE masked > 0) AS masked,
         COUNT(*) FILTER (WHERE files) AS files,
         COUNT(*) FILTER (WHERE files_blocked) AS files_blocked,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY step_ms) AS p50,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY step_ms) AS p95
  FROM runs
  GROUP BY GROUPING SETS ((outcome), ())`;

/**
 * Steps that called a service, or the gateway's own patterns, in those runs.
 * The rows with `is_total` are one service each; the others split it by the
 * failure token of the trace (NULL: the step did not fail).
 */
const STEPS_SQL = `
  WITH steps AS (
    SELECT COALESCE(s->'detail'->>'guardrail', s->'detail'->>'decision') AS service,
           s->'detail'->>'failed' AS failed,
           (s->>'durationMs')::numeric AS ms
    FROM workflow_runs wr CROSS JOIN LATERAL ${STEPS_OF_RUN} s
    WHERE ${RUN_WINDOW} AND s->>'type' IN ('guard', 'decision')
  )
  SELECT service, failed, GROUPING(failed) = 1 AS is_total, COUNT(*) AS count,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) AS p50,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY ms) AS p95
  FROM steps
  GROUP BY GROUPING SETS ((service, failed), (service))`;

/** Decision steps of those runs, by the model the step asked. */
const DECISION_MODELS_SQL = `
  SELECT s->'detail'->>'model' AS model, COUNT(*) AS count
  FROM workflow_runs wr CROSS JOIN LATERAL ${STEPS_OF_RUN} s
  WHERE ${RUN_WINDOW} AND s->>'type' = 'decision'
  GROUP BY 1`;

interface CountsRow {
  saved: string;
  enabled: string;
  requests: string;
}

interface RunRow extends BucketRow {
  is_total: boolean;
  masked: string;
  files?: string;
  files_blocked?: string;
  p50: string | number | null;
  p95: string | number | null;
}

interface StepRow {
  service: string | null;
  failed: string | null;
  is_total: boolean;
  count: string;
  p50: string | number | null;
  p95: string | number | null;
}

interface ModelRow {
  model: string | null;
  count: string;
}

type RunFields = Pick<
  TelemetryWorkflowFields,
  | 'workflow_runs_24h'
  | 'workflow_runs_by_outcome'
  | 'workflow_runs_masked_24h'
  | 'workflow_runs_with_files_24h'
  | 'workflow_runs_files_blocked_24h'
  | 'workflow_ms_p50'
  | 'workflow_ms_p95'
>;

type StepFields = Pick<
  TelemetryWorkflowFields,
  'workflow_step_calls' | 'workflow_step_failures' | 'workflow_step_ms_p50' | 'workflow_step_ms_p95'
>;

/**
 * The report's workflow fields: how many keys have a workflow, what the
 * switched-on ones are made of, which services of the market they call, how
 * their runs of the last 24 hours went, what their checks answered and the
 * answers they held for a person. Read from the tables the feature
 * already keeps (no counter per call). They travel as one group, marked by
 * `workflows_saved`: if a query fails the whole group is left out.
 *
 * Runs are read from `workflow_runs`, which keeps them 30 days: every run of
 * the window is counted.
 *
 * The queries run one after the other, so the report never holds more than
 * one connection of the pool the requests are served from.
 */
@Injectable()
export class WorkflowAggregatesService {
  private readonly logger = new Logger(WorkflowAggregatesService.name);

  constructor(
    @InjectRepository(ManifestRequest)
    private readonly requests: Repository<ManifestRequest>,
  ) {}

  async build(): Promise<TelemetryWorkflowFields | Record<string, never>> {
    const db = this.requests.manager;
    try {
      const counts = await db.query<CountsRow[]>(COUNTS_SQL);
      const definitions = await db.query<WorkflowShapeRow[]>(DEFINITIONS_SQL);
      const connections = await db.query<ConnectionRow[]>(CONNECTIONS_SQL);
      const runs = await db.query<RunRow[]>(RUNS_SQL);
      const steps = await db.query<StepRow[]>(STEPS_SQL);
      const models = await db.query<ModelRow[]>(DECISION_MODELS_SQL);
      const verdicts = await db.query<VerdictRow[]>(VERDICTS_SQL);
      const reviews = await db.query<ReviewRow[]>(REVIEWS_SQL);
      return {
        workflows_saved: Number(counts[0]?.saved ?? 0),
        workflows_enabled: Number(counts[0]?.enabled ?? 0),
        ...shapeWorkflows(definitions, connections),
        guardrail_connections_by_service: connectionsByService(connections),
        workflow_requests_24h: Number(counts[0]?.requests ?? 0),
        ...runFields(runs),
        ...stepFields(steps),
        workflow_decision_calls_by_model: callsByModel(models),
        ...verdictFields(verdicts),
        ...reviewFields(reviews),
      };
    } catch (error) {
      this.logger.debug(
        `Telemetry workflow fields unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {};
    }
  }
}

function runFields(rows: RunRow[]): RunFields {
  const total = rows.find((row) => row.is_total);
  return {
    workflow_runs_24h: Number(total?.count ?? 0),
    workflow_runs_by_outcome: bucketsToRecord(
      rows.filter((row) => !row.is_total),
      'unknown',
      OUTCOMES,
    ),
    workflow_runs_masked_24h: Number(total?.masked ?? 0),
    workflow_runs_with_files_24h: Number(total?.files ?? 0),
    workflow_runs_files_blocked_24h: Number(total?.files_blocked ?? 0),
    workflow_ms_p50: roundMs(total?.p50),
    workflow_ms_p95: roundMs(total?.p95),
  };
}

function stepFields(rows: StepRow[]): StepFields {
  const fields: StepFields = {
    workflow_step_calls: {},
    workflow_step_failures: {},
    workflow_step_ms_p50: {},
    workflow_step_ms_p95: {},
  };
  // Two raw ids can fold into `other`: the busiest one speaks for its timing.
  const busiest = new Map<string, number>();
  for (const row of rows) {
    const service = serviceKey(row.service);
    const count = Number(row.count);
    if (!row.is_total) {
      if (row.failed !== null) add(fields.workflow_step_failures, failureKey(service, row), count);
      continue;
    }
    add(fields.workflow_step_calls, service, count);
    if (count <= (busiest.get(service) ?? 0)) continue;
    busiest.set(service, count);
    setMs(fields.workflow_step_ms_p50, service, row.p50);
    setMs(fields.workflow_step_ms_p95, service, row.p95);
  }
  return fields;
}

/** A model the public catalogue does not name is counted as `other`, never named. */
function callsByModel(rows: ModelRow[]): Record<string, number> {
  const calls: Record<string, number> = {};
  for (const row of rows) add(calls, decisionModelKey(row.model), Number(row.count));
  return calls;
}

const failureKey = (service: string, row: StepRow): string =>
  `${service}:${failureClass(row.failed ?? '')}`;

function add(counts: Record<string, number>, key: string, count: number): void {
  counts[key] = (counts[key] ?? 0) + count;
}

function setMs(target: Record<string, number>, key: string, value: StepRow['p50']): void {
  const ms = roundMs(value);
  if (ms !== null) target[key] = ms;
}

function roundMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = Number(value);
  return Number.isFinite(ms) ? Math.round(ms) : null;
}
