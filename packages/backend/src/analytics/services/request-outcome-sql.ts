import type { AgentScope } from './analytics-scope.service';
import {
  sqlAgentScope,
  sqlExcludePlayground,
  sqlIsCompletedStatus,
  sqlIsSuccessStatus,
} from './query-helpers';

/** Same ranking as the Requests list: success wins, else the terminal failure. */
export const TERMINAL_RANK = `CASE WHEN ${sqlIsSuccessStatus('pa.status')} THEN 3
       WHEN NOT COALESCE(pa.superseded, false)
            AND pa.status NOT IN ('fallback_error', 'auto_fixed') THEN 2
       ELSE 1 END`;

/**
 * Rows a request-level query counts. Bound parameters: `$1` tenant, `$2` lower
 * bound, `$3` upper bound (only when `hasTo`), then the agent ID (only when
 * scoped). `tagFilter` adds the tag predicate of an alias (see sqlTagFilterFor).
 */
export interface RequestWindow {
  agentScope: AgentScope | undefined;
  hasTo: boolean;
  tagFilter: (alias: string) => string;
}

function windowPredicate(alias: string, { agentScope, hasTo, tagFilter }: RequestWindow): string {
  return `${alias}.tenant_id = $1
          AND ${alias}.timestamp >= $2
          ${hasTo ? `AND ${alias}.timestamp < $3` : ''}
          AND ${sqlIsCompletedStatus(`${alias}.status`)}
          ${sqlAgentScope(alias, `$${hasTo ? 4 : 3}`, agentScope)}
          ${tagFilter(alias)}
          AND ${sqlExcludePlayground(alias)}`;
}

/** The logical requests (alias `r`) of the window. */
export function requestWindowPredicate(window: RequestWindow): string {
  return windowPredicate('r', window);
}

/**
 * Unlinked legacy attempts (pre-backfill): each is its own synthetic request,
 * matching the KPI's scoped_requests universe. `attribution` lists the extra
 * attempt columns the other branch of the UNION carries.
 */
export function unlinkedAttemptsSql(window: RequestWindow, attribution: string[] = []): string {
  return `SELECT
          pa.id,
          pa.timestamp,
          pa.status,
          CASE WHEN pa.autofix_role = 'retry' AND ${sqlIsSuccessStatus('pa.status')}
            THEN 'retry_succeeded' ELSE NULL END,
          pa.agent_name,
          pa.agent_id,
          pa.tags,
          pa.fallback_from_model${attribution.map((column) => `,\n          pa.${column}`).join('')}
        FROM agent_messages pa
        WHERE pa.request_id IS NULL
          AND ${windowPredicate('pa', window)}`;
}

/**
 * How far before its request an attempt may be stamped and still be found as a
 * fallback candidate. Writers stamp a request at ingress, or with its earliest
 * attempt, so attempts start at or after it (one legacy path backdates by a
 * second); a day leaves room for clock differences between replicas. There is
 * no upper bound: a fallback can start after the window closed.
 */
const FALLBACK_CANDIDATE_MARGIN = '1 day';

/**
 * One row per logical request with how it ended, for the counts that do not
 * attribute a request to a provider, model or connection.
 *
 * Only a request with a fallback attempt can have ended on one, and those are
 * few and listed by `IDX_agent_messages_fallback_window`. So the terminal
 * attempt is looked up for these requests alone, instead of joining and sorting
 * every attempt of the window. `fallback_from_model` is that of the terminal
 * attempt, and is only filled in for successful requests: no other outcome
 * reads it. Pass `outcome: false` when the query just counts requests.
 */
export function requestOutcomeCte(window: RequestWindow, { outcome = true } = {}): string {
  const terminalFallback = `CASE WHEN fb.request_id IS NOT NULL AND ${sqlIsSuccessStatus('r.status')} THEN (
            SELECT pa.fallback_from_model
            FROM agent_messages pa
            WHERE pa.request_id = r.id
            ORDER BY ${TERMINAL_RANK} DESC, pa.timestamp DESC, pa.id DESC
            LIMIT 1
          ) END`;
  const candidatesJoin = `LEFT JOIN (
          SELECT DISTINCT c.request_id
          FROM agent_messages c
          WHERE c.tenant_id = $1
            AND c.timestamp >= $2::timestamp - INTERVAL '${FALLBACK_CANDIDATE_MARGIN}'
            AND c.fallback_from_model IS NOT NULL
            AND c.request_id IS NOT NULL
        ) fb ON fb.request_id = r.id`;
  return `WITH terminal AS (
      (
        SELECT
          r.id,
          r.timestamp AS ts,
          r.status AS request_status,
          r.autofix_status,
          r.agent_name,
          r.agent_id,
          r.tags,
          ${outcome ? terminalFallback : 'NULL::varchar'} AS fallback_from_model
        FROM requests r
        ${outcome ? candidatesJoin : ''}
        WHERE ${requestWindowPredicate(window)}
      )
      UNION ALL
      (
        ${unlinkedAttemptsSql(window)}
      )
    )`;
}
