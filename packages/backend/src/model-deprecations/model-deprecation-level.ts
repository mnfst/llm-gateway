import type {
  CatalogModel,
  ModelDeprecation,
  ModelDeprecationLevel,
} from './model-deprecation.types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Today's date in UTC as `YYYY-MM-DD`, the format the catalogue uses. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Whole days from one `YYYY-MM-DD` day to another. Negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/**
 * Level of a catalogue entry on a given UTC day:
 * - no shutdown date: `deprecated`, or `redirected` when the provider already
 *   routes calls to a newer model;
 * - shutdown date reached: `retired` when calls fail, else `redirected`;
 * - shutdown within `imminentDays` (inclusive): `imminent`;
 * - anything later: `scheduled`.
 */
export function deprecationLevel(
  entry: Pick<CatalogModel, 'outcome' | 'shutdown_on'>,
  today: string,
  imminentDays: number,
): { level: ModelDeprecationLevel; daysUntilShutdown: number | null } {
  const redirected = entry.outcome === 'redirected';
  if (entry.shutdown_on === null) {
    return { level: redirected ? 'redirected' : 'deprecated', daysUntilShutdown: null };
  }
  const daysUntilShutdown = daysBetween(today, entry.shutdown_on);
  if (daysUntilShutdown <= 0) {
    return { level: redirected ? 'redirected' : 'retired', daysUntilShutdown };
  }
  return { level: daysUntilShutdown <= imminentDays ? 'imminent' : 'scheduled', daysUntilShutdown };
}

export function describeDeprecation(
  entry: CatalogModel,
  providerName: string,
  today: string,
  imminentDays: number,
): ModelDeprecation {
  const { level, daysUntilShutdown } = deprecationLevel(entry, today, imminentDays);
  return {
    level,
    outcome: entry.outcome,
    shutdown_on: entry.shutdown_on,
    announced_on: entry.announced_on,
    days_until_shutdown: daysUntilShutdown,
    replacement: entry.replacement,
    url: entry.url,
    provider_name: providerName,
  };
}
