import { QueryFailedError } from 'typeorm';

const PG_UNIQUE_VIOLATION = '23505';

/** Whether PostgreSQL refused a write because `table` already holds the same unique value. */
export function isUniqueViolationOn(table: string, error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const { code, table: refusedBy } = error.driverError as { code?: string; table?: string };
  return code === PG_UNIQUE_VIOLATION && refusedBy === table;
}
