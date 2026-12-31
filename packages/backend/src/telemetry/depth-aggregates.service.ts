import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ERROR_ORIGINS } from 'manifest-shared';
import { ManifestRequest } from '../entities/request.entity';
import { sqlIsFailedStatus, sqlIsSuccessStatus } from '../analytics/services/query-helpers';
import { bucketsToRecord, type BucketRow } from './buckets';
import { detectDeployment } from './deployment';
import type { TelemetryDepthFields } from './dto/telemetry-payload';

const WINDOW = `r.timestamp >= NOW() - INTERVAL '24 hours'`;
const ORIGIN_WHITELIST: ReadonlySet<string> = new Set<string>(ERROR_ORIGINS);

/**
 * How a request ended, in the order Peacock classifies them: a failure, then a
 * success Auto-fix saved, then one a fallback hop saved, then a plain success.
 */
const OUTCOME_SQL = `
  SELECT
    CASE
      WHEN r.status IN ('pending', 'cancelled') THEN r.status
      WHEN ${sqlIsFailedStatus('r.status')} THEN 'failed'
      WHEN r.autofix_status = 'retry_succeeded' THEN 'healed'
      WHEN EXISTS (
        SELECT 1 FROM agent_messages am
         WHERE am.request_id = r.id
           AND am.fallback_from_model IS NOT NULL
           AND ${sqlIsSuccessStatus('am.status')}
      ) THEN 'fallback'
      ELSE 'success'
    END AS bucket,
    COUNT(*) AS count
  FROM requests r
  WHERE ${WINDOW}
  GROUP BY 1`;

const LATENCY_SQL = `
  SELECT
    percentile_cont(0.5) WITHIN GROUP (ORDER BY r.duration_ms) AS p50,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY r.duration_ms) AS p95
  FROM requests r
  WHERE ${WINDOW} AND r.duration_ms IS NOT NULL AND ${sqlIsSuccessStatus('r.status')}`;

const TEAM_SQL = `
  SELECT
    (SELECT COUNT(*) FROM "user") AS users_total,
    (SELECT COUNT(DISTINCT r.user_id) FROM requests r
      WHERE ${WINDOW} AND r.user_id IS NOT NULL) AS users_active`;

const ORIGIN_SQL = `
  SELECT r.error_origin AS bucket, COUNT(*) AS count
  FROM requests r
  WHERE ${WINDOW} AND ${sqlIsFailedStatus('r.status')}
  GROUP BY r.error_origin`;

const HAS_FALLBACK = (column: string) =>
  `(CASE WHEN jsonb_typeof(${column}) = 'array' THEN jsonb_array_length(${column}) ELSE 0 END) > 0`;
const LIVE_AGENT = `a.deleted_at IS NULL AND a.is_playground = false`;

/** Features set up on the install, each counted from its own config table. */
const FEATURES_SQL = `
  SELECT
    (SELECT COUNT(*) FROM tier_assignments t JOIN agents a ON a.id = t.agent_id
      WHERE ${LIVE_AGENT} AND ${HAS_FALLBACK('t.fallback_routes')})
    + (SELECT COUNT(*) FROM specificity_assignments s JOIN agents a ON a.id = s.agent_id
      WHERE ${LIVE_AGENT} AND s.is_active AND ${HAS_FALLBACK('s.fallback_routes')})
    + (SELECT COUNT(*) FROM header_tiers h JOIN agents a ON a.id = h.agent_id
      WHERE ${LIVE_AGENT} AND h.enabled AND ${HAS_FALLBACK('h.fallback_routes')}) AS fallback_routes,
    (SELECT COUNT(*) FROM header_tiers h JOIN agents a ON a.id = h.agent_id
      WHERE ${LIVE_AGENT} AND h.enabled) AS header_tiers,
    (SELECT COUNT(*) FROM specificity_assignments s JOIN agents a ON a.id = s.agent_id
      WHERE ${LIVE_AGENT} AND s.is_active) AS specificity_routing,
    (SELECT COUNT(*) FROM agents a
      WHERE ${LIVE_AGENT} AND a.complexity_routing_enabled) AS complexity_routing,
    (SELECT COUNT(*) FROM agents a WHERE ${LIVE_AGENT} AND a.autofix_enabled IS TRUE) AS autofix,
    (SELECT COUNT(*) FROM agents a WHERE ${LIVE_AGENT} AND a.record_messages) AS request_recording,
    (SELECT COUNT(*) FROM notification_rules n
      WHERE n.is_active AND n.action IN ('notify', 'both')) AS spend_alerts,
    (SELECT COUNT(*) FROM notification_rules n
      WHERE n.is_active AND n.action IN ('block', 'both')) AS spend_limits,
    (SELECT COUNT(*) FROM custom_providers c WHERE c.removed_at IS NULL) AS custom_providers,
    (SELECT COUNT(*) FROM tenant_providers p WHERE p.is_active) AS provider_connections,
    (SELECT COUNT(*) FROM tenant_providers p
      WHERE p.is_active AND p.auth_type = 'subscription') AS subscription_connections,
    (SELECT COUNT(*) FROM email_provider_configs e WHERE e.is_active) AS email_provider`;

interface LatencyRow {
  p50: string | number | null;
  p95: string | number | null;
}

interface TeamRow {
  users_total: string;
  users_active: string;
}

/**
 * The report's depth fields: where the install runs, its team, how requests
 * end and which features are set up. They travel as one group, so the
 * receiver can tell a report that has them by `deployment`. If any query
 * fails, the whole group is left out rather than sent with made-up zeros.
 */
@Injectable()
export class DepthAggregatesService {
  private readonly logger = new Logger(DepthAggregatesService.name);

  constructor(
    @InjectRepository(ManifestRequest)
    private readonly requests: Repository<ManifestRequest>,
  ) {}

  async build(): Promise<TelemetryDepthFields | Record<string, never>> {
    const db = this.requests.manager;
    try {
      const [team, latency, outcomes, origins, features] = await Promise.all([
        db.query<TeamRow[]>(TEAM_SQL),
        db.query<LatencyRow[]>(LATENCY_SQL),
        db.query<BucketRow[]>(OUTCOME_SQL),
        db.query<BucketRow[]>(ORIGIN_SQL),
        db.query<Array<Record<string, string>>>(FEATURES_SQL),
      ]);
      return {
        deployment: detectDeployment(),
        users_total: Number(team[0]?.users_total ?? 0),
        users_active_24h: Number(team[0]?.users_active ?? 0),
        latency_ms_p50: roundMs(latency[0]?.p50),
        latency_ms_p95: roundMs(latency[0]?.p95),
        requests_by_outcome: bucketsToRecord(outcomes, 'unknown'),
        errors_by_origin: bucketsToRecord(origins, 'unknown', ORIGIN_WHITELIST),
        features_in_use: toCounts(features[0]),
      };
    } catch (error) {
      this.logger.debug(
        `Telemetry depth fields unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {};
    }
  }
}

function roundMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = Number(value);
  return Number.isFinite(ms) ? Math.round(ms) : null;
}

function toCounts(row: Record<string, string> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(row ?? {})) out[key] = Number(value);
  return out;
}
