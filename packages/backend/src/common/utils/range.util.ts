import { formatLocalIso } from './postgres-sql';

/**
 * The set of analytics range tokens accepted by range-query DTOs. Single
 * source of truth so DTO validation and {@link rangeToInterval} cannot drift.
 */
export const RANGE_VALUES = ['1h', '6h', '24h', '7d', '30d', '90d', '365d'] as const;
export type RangeValue = (typeof RANGE_VALUES)[number];

export function rangeToInterval(range: string): string {
  switch (range) {
    case '1h':
      return '1 hour';
    case '6h':
      return '6 hours';
    case '24h':
      return '24 hours';
    case '7d':
      return '7 days';
    case '30d':
      return '30 days';
    case '90d':
      return '90 days';
    case '365d':
      return '365 days';
    default:
      return '24 hours';
  }
}

export function rangeToPreviousInterval(range: string): string {
  switch (range) {
    case '1h':
      return '2 hours';
    case '6h':
      return '12 hours';
    case '24h':
      return '48 hours';
    case '7d':
      return '14 days';
    case '30d':
      return '60 days';
    case '90d':
      return '180 days';
    case '365d':
      return '730 days';
    default:
      return '48 hours';
  }
}

export function isHourlyRange(range: string): boolean {
  return ['1h', '6h', '24h'].includes(range);
}

/** Days covered by each daily range. The hourly ranges are not listed. */
const DAILY_RANGE_DAYS: Readonly<Record<string, number>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '365d': 365,
};

function utcMidnightDaysAgo(days: number, now: Date): Date {
  const date = new Date(now.getTime());
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

/**
 * The UTC day (YYYY-MM-DD) that opens a daily range: `7d` is today and the
 * six UTC days before it, like the agent_usage_daily rollup. `windowsBack: 2`
 * gives the day that opens the previous window. Undefined for hourly ranges.
 */
export function rangeStartDay(
  range: string,
  windowsBack = 1,
  now: Date = new Date(),
): string | undefined {
  const days = DAILY_RANGE_DAYS[range];
  if (days === undefined) return undefined;
  return utcMidnightDaysAgo(days * windowsBack - 1, now)
    .toISOString()
    .slice(0, 10);
}

function windowStart(range: string, windowsBack: number, now: Date): string {
  const day = rangeStartDay(range, windowsBack, now);
  if (day === undefined) {
    const hours = Number(rangeToInterval(range).split(' ')[0]);
    return formatLocalIso(new Date(now.getTime() - hours * windowsBack * 3_600_000));
  }
  return formatLocalIso(new Date(`${day}T00:00:00.000Z`));
}

/**
 * The lower bound the Overview analytics use for a range (LEAD-D14), as a
 * local timestamp like computeCutoff(). A daily range starts at UTC
 * midnight of {@link rangeStartDay}, so the raw queries count the same whole
 * days as the agent_usage_daily rollup. An hourly range stays a rolling window.
 * The Requests log (messages-query.service.ts) keeps a rolling window for
 * every range on purpose (S4-D6, pinned by test/analytics-window.e2e-spec.ts).
 */
export function rangeCutoff(range: string, now: Date = new Date()): string {
  return windowStart(range, 1, now);
}

/** The lower bound of the window before the current one, on the same rule. */
export function rangePreviousCutoff(range: string, now: Date = new Date()): string {
  return windowStart(range, 2, now);
}
