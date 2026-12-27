/**
 * A stored timestamp as an ISO-8601 string. TypeORM returns `timestamp`
 * columns as Date; a string (a raw query, another driver) is parsed the same
 * way the pg driver reads one, and kept as it is when it is no date at all.
 * Null or undefined is the empty string.
 */
export function toIsoDate(value: Date | string | null | undefined): string {
  if (value instanceof Date) return value.toISOString();
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}
