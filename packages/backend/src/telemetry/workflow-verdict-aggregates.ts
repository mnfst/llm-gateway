import { WORKFLOW_REVIEW_STATUSES } from 'manifest-shared';
import { SQL_UTC_NOW } from '../common/utils/postgres-sql';
import { bucketsToRecord, type BucketRow } from './buckets';
import type { TelemetryWorkflowFields } from './dto/telemetry-payload';
import { decisionModelKey, serviceKey } from './workflow-shape';

/**
 * What the checks of the window answered, and the answers held for a person.
 * Read from the trace of the runs (`workflow_runs.result`) and from
 * `workflow_reviews`. A verdict leaves as one word of a fixed list: the name
 * of an option, a category or a text never does.
 */

/**
 * `created_at` of a run and of a review is UTC wall-clock in a `timestamp`
 * column: it is compared with a `timestamp` of the same kind, whatever the
 * time zone of the session.
 */
const UTC_NOW = SQL_UTC_NOW;
// The column is compared as it is: a range scan on IDX_workflow_runs_created_at.
export const RUN_WINDOW = `wr.created_at >= ${UTC_NOW} - INTERVAL '24 hours'`;

export const STEPS_OF_RUN = `jsonb_array_elements(
  CASE WHEN jsonb_typeof(wr.result->'steps') = 'array' THEN wr.result->'steps' ELSE '[]'::jsonb END
)`;

/** A guard step that was not shown an image or a file of the request. */
export const GUARD_SAW_FILES = `s->>'type' = 'guard' AND CASE
  WHEN jsonb_typeof(s->'detail'->'files') = 'number' THEN (s->'detail'->>'files')::numeric > 0
  ELSE false END`;

/**
 * That step stopped the request for it, before its guardrail was called: the
 * trace has no verdict, and no failure of the guardrail either (a guardrail
 * that cannot be reached also stops a request that carries a file).
 */
export const STOPPED_FOR_FILES = `s->'detail'->>'blocked' = 'true'
  AND s->'detail'->'flagged' IS NULL AND s->'detail'->'failed' IS NULL`;

/**
 * The steps of those runs that got an answer, by what it was. A step that
 * failed or was skipped is left out: nothing answered. The verdict of a
 * choice is the name of an option, which a person typed: it is counted as
 * `option` here, so the name never leaves the database.
 */
export const VERDICTS_SQL = `
  SELECT s->>'type' AS type,
         COALESCE(s->'detail'->>'guardrail', s->'detail'->>'decision') AS service,
         s->'detail'->>'model' AS model,
         CASE
           WHEN s->>'type' = 'guard' THEN
             CASE WHEN s->'detail'->>'flagged' = 'true' THEN 'flagged' ELSE 'clean' END
           WHEN s->'detail'->>'verdict' = 'unsure' THEN 'unsure'
           WHEN s->'detail'->>'kind' IS DISTINCT FROM 'choice'
             AND s->'detail'->>'verdict' IN ('yes', 'no') THEN s->'detail'->>'verdict'
           ELSE 'option'
         END AS verdict,
         COUNT(*) AS count
  FROM workflow_runs wr CROSS JOIN LATERAL ${STEPS_OF_RUN} s
  WHERE ${RUN_WINDOW}
    AND s->'detail'->'failed' IS NULL AND s->'detail'->'skipped' IS NULL
    AND ((s->>'type' = 'guard' AND jsonb_typeof(s->'detail'->'flagged') = 'boolean')
      OR (s->>'type' = 'decision' AND jsonb_typeof(s->'detail'->'verdict') = 'string'))
  GROUP BY 1, 2, 3, 4`;

/**
 * Reviews created in the window by what became of them, then one row
 * (`waiting`) with the answers waiting now, whenever they were held.
 */
export const REVIEWS_SQL = `
  SELECT wv.status AS bucket, false AS waiting, COUNT(*) AS count
  FROM workflow_reviews wv
  WHERE wv.created_at >= ${UTC_NOW} - INTERVAL '24 hours'
  GROUP BY wv.status
  UNION ALL
  SELECT NULL AS bucket, true AS waiting, COUNT(*) AS count
  FROM workflow_reviews wv
  WHERE wv.status = 'pending'`;

export interface VerdictRow {
  type: string;
  service: string | null;
  model: string | null;
  verdict: string;
  count: string;
}

export interface ReviewRow extends BucketRow {
  waiting: boolean;
}

const GUARD_VERDICTS: ReadonlySet<string> = new Set(['flagged', 'clean']);
const DECISION_VERDICTS: ReadonlySet<string> = new Set(['yes', 'no', 'unsure', 'option']);
const REVIEW_STATUSES: ReadonlySet<string> = new Set(WORKFLOW_REVIEW_STATUSES);

type VerdictFields = Pick<
  TelemetryWorkflowFields,
  'workflow_step_verdicts' | 'workflow_decision_verdicts_by_model'
>;

type ReviewFields = Pick<
  TelemetryWorkflowFields,
  'workflow_reviews_24h' | 'workflow_reviews_pending'
>;

function add(counts: Record<string, number>, key: string, count: number): void {
  counts[key] = (counts[key] ?? 0) + count;
}

/**
 * `<service>:<verdict>` for every step, and `<model>:<verdict>` for the
 * decision steps. A row whose verdict is not of the list is dropped.
 */
export function verdictFields(rows: readonly VerdictRow[]): VerdictFields {
  const fields: VerdictFields = {
    workflow_step_verdicts: {},
    workflow_decision_verdicts_by_model: {},
  };
  for (const row of rows) {
    const decision = row.type === 'decision';
    if (!(decision ? DECISION_VERDICTS : GUARD_VERDICTS).has(row.verdict)) continue;
    const count = Number(row.count);
    add(fields.workflow_step_verdicts, `${serviceKey(row.service)}:${row.verdict}`, count);
    if (!decision) continue;
    const model = decisionModelKey(row.model);
    add(fields.workflow_decision_verdicts_by_model, `${model}:${row.verdict}`, count);
  }
  return fields;
}

export function reviewFields(rows: readonly ReviewRow[]): ReviewFields {
  const waiting = rows.find((row) => row.waiting);
  return {
    workflow_reviews_24h: bucketsToRecord(
      rows.filter((row) => !row.waiting),
      'unknown',
      REVIEW_STATUSES,
    ),
    workflow_reviews_pending: Number(waiting?.count ?? 0),
  };
}
