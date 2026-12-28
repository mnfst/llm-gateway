import { toLocalSqlTimestamp } from './postgres-sql';

export interface PeriodBoundaries {
  periodStart: string;
  periodEnd: string;
  /** When the period that periodStart opens ends: the instant a limit resets. */
  periodResetAt: string;
}

/**
 * Which clock hour a period is read from. A block limit counts the current
 * hour, so it clears at the top of the next one. The alert cron runs at the
 * top of the hour and reads the hour that just ended, so its first run of a day
 * still reads the day, week or month that this hour closed.
 */
export type HourWindow = 'current' | 'previous';

const HOUR_MS = 3_600_000;

function periodStartDate(period: string, now: Date, hourWindow: HourWindow): Date {
  const topOfHour = new Date(now.getTime());
  topOfHour.setMinutes(0, 0, 0);
  const at = hourWindow === 'previous' ? new Date(topOfHour.getTime() - 1) : now;
  const [year, month, date] = [at.getFullYear(), at.getMonth(), at.getDate()];
  switch (period) {
    case 'day':
      return new Date(year, month, date);
    case 'week':
      return new Date(year, month, date - ((at.getDay() + 6) % 7));
    case 'month':
      return new Date(year, month, 1);
    default:
      // 'hour', and any unknown period. The previous hour is one elapsed hour
      // before the top of this one: a local `getHours() - 1` names an hour
      // that does not exist on a spring-forward night.
      return new Date(topOfHour.getTime() - (hourWindow === 'previous' ? HOUR_MS : 0));
  }
}

function periodEndDate(period: string, start: Date): Date {
  const [year, month, date] = [start.getFullYear(), start.getMonth(), start.getDate()];
  switch (period) {
    case 'day':
      return new Date(year, month, date + 1);
    case 'week':
      return new Date(year, month, date + 7);
    case 'month':
      return new Date(year, month + 1, 1);
    default:
      return new Date(start.getTime() + HOUR_MS);
  }
}

// Boundaries are computed in the Node process's LOCAL timezone, not UTC, because
// they are compared against `agent_messages.timestamp` — which the pg driver
// stores as a local-time `timestamp without time zone`. A UTC boundary would be
// offset from the stored values by the process TZ, so `periodEnd` (UTC "now")
// lands behind the local-time rows and the SUM silently reads ~0, meaning token
// /cost limits never trip. Use local Date constructors + toLocalSqlTimestamp to
// stay aligned with how the rows are written (see computeCutoff for the same
// rationale on the analytics range cutoffs).
//
// periodEnd is "now", capped at the end of the period: a late cron run (or the
// startup catch-up) reading a period that is over must not sum what came after it.
export function computePeriodBoundaries(period: string, hourWindow: HourWindow): PeriodBoundaries {
  const now = new Date();
  const start = periodStartDate(period, now, hourWindow);
  const end = periodEndDate(period, start);
  return {
    periodStart: toLocalSqlTimestamp(start),
    periodEnd: toLocalSqlTimestamp(end < now ? end : now),
    periodResetAt: toLocalSqlTimestamp(end),
  };
}
