/**
 * Postgres SQL helpers: TypeORM column type factories + hand-rolled SQL
 * expressions (bucketing, casts, interval math) used by analytics and
 * entity definitions.
 */

/**
 * TypeORM column type for timestamp columns.
 */
export function timestampType(): 'timestamp' {
  return 'timestamp';
}

/**
 * Column default factory for timestamp columns.
 */
export function timestampDefault(): () => string {
  return () => 'NOW()';
}

/**
 * The current UTC wall-clock time, for a `timestamp` column that holds UTC
 * whatever the timezone of the Node process and of the session (the workflow
 * and guardrail tables). Never write such a column from a JS Date or an ISO
 * string through TypeORM: it turns both into a Date, which the pg driver
 * serialises in the process's local time.
 */
export const SQL_UTC_NOW = `(NOW() AT TIME ZONE 'UTC')`;

/** {@link SQL_UTC_NOW} as the value of a column in a TypeORM insert or update. */
export const utcNow = (): string => SQL_UTC_NOW;

/**
 * Compute an ISO cutoff for an interval string (e.g. '7 days').
 *
 * Returns a local-time ISO string (no 'Z' suffix) because the pg driver
 * serialises JS Dates in the Node process's local timezone and PostgreSQL
 * stores them as `timestamp without time zone`. Comparing with a local-time
 * cutoff avoids the ~TZ-offset data gap that UTC cutoffs would cause.
 */
export function computeCutoff(interval: string): string {
  const ms = intervalToMs(interval);
  const cutoff = new Date(Date.now() - ms);
  return formatLocalIso(cutoff);
}

function intervalToMs(interval: string): number {
  const match = interval.match(/^(\d+)\s+(hour|hours|day|days)$/);
  if (!match) {
    console.warn(`postgres-sql: unrecognized interval "${interval}", defaulting to 24 hours`);
    return 24 * 60 * 60 * 1000;
  }
  const n = parseInt(match[1], 10);
  const unit = match[2];
  return unit.startsWith('hour') ? n * 3600_000 : n * 86400_000;
}

export function sqlNow(): string {
  return formatLocalIso(new Date());
}

/**
 * The timezone the stored `timestamp without time zone` values are written
 * in: the Node process's, because the pg driver serialises JS Dates in local
 * time. The agent_usage_daily rollup reads stored values with the same zone.
 * An empty `TZ` makes Node report `Etc/Unknown`, a name Postgres refuses, so
 * it reads as UTC, like a missing zone.
 */
export function storageTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && zone !== 'Etc/Unknown' ? zone : 'UTC';
}

/**
 * A stored local timestamp column as UTC wall-clock time, like the
 * agent_usage_daily rollup: read it in {@link storageTimeZone}, then convert
 * to UTC. The result does not depend on the Postgres session timezone.
 */
export function sqlUtcTimestamp(col: string): string {
  const zone = storageTimeZone().replace(/'/g, "''");
  return `((${col} AT TIME ZONE '${zone}') AT TIME ZONE 'UTC')`;
}

/**
 * The UTC day (YYYY-MM-DD) of a stored local timestamp column (LEAD-D24).
 * Every analytics day bucket is a UTC day, like the rollup and the frontend's
 * fillDailyGaps, whatever timezone the Node process and the session use.
 */
export function sqlDateBucket(col: string): string {
  return `to_char(${sqlUtcTimestamp(col)}::date, 'YYYY-MM-DD')`;
}

/**
 * The UTC hour (YYYY-MM-DDTHH:00:00Z) of a stored local timestamp column. It
 * names an instant, so the frontend's fillDailyGaps can place it whatever the
 * timezone of the browser.
 */
export function sqlHourBucket(col: string): string {
  return `to_char(date_trunc('hour', ${sqlUtcTimestamp(col)}), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
}

export function sqlCastFloat(col: string): string {
  return `${col}::float`;
}

/**
 * Returns a SQL expression that treats negative costs as NULL.
 * Negative costs indicate failed pricing lookups and should not be
 * included in aggregations or displayed as real dollar amounts.
 */
export function sqlSanitizeCost(col: string): string {
  return `CASE WHEN ${col} >= 0 THEN ${col} ELSE NULL END`;
}

/**
 * Format a Date as a Postgres-friendly timestamp string
 * (`YYYY-MM-DD HH:MM:SS` — space-separated, no timezone suffix).
 *
 * Used for notification-log / notification-rule `created_at` / `sent_at` writes.
 * This emits UTC and is space-separated, intentionally distinct from
 * {@link sqlNow} / {@link computeCutoff}, which emit local-time strings for the
 * analytics range cutoffs.
 *
 * Do NOT use this to build window boundaries compared against
 * `agent_messages.timestamp` — those rows are stored in local time, so a UTC
 * boundary is offset by the process TZ and silently drops rows. Use
 * {@link toLocalSqlTimestamp} for that (see computePeriodBoundaries).
 */
export function toSqlTimestamp(d: Date = new Date()): string {
  return d.toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
}

/**
 * Local-time variant of {@link toSqlTimestamp}: formats the wall-clock time in
 * the Node process's local timezone as `YYYY-MM-DD HH:MM:SS` (space-separated,
 * no timezone suffix).
 *
 * This is the correct format for period boundaries compared against
 * `agent_messages.timestamp`: the pg driver serialises stored Dates in local
 * time, so a UTC boundary would be offset from the stored values by the
 * process's TZ offset — silently dropping rows near (and, for `periodEnd`, well
 * within) the window. Mirrors the rationale on {@link computeCutoff}.
 */
export function toLocalSqlTimestamp(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/**
 * Format a Date as a local-time ISO-8601 string without timezone suffix.
 * Matches the format PostgreSQL stores for `timestamp without time zone`
 * when the pg driver serialises JS Dates in the Node process's local TZ.
 */
export function formatLocalIso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}
