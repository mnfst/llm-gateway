import { NO_TAG_SERIES_KEY, TAG_SERIES_VALUE_PREFIX } from 'manifest-shared';

/**
 * The Platform filter (PLATFORM_FILTER_KEY): the row's key has one of the
 * platforms. The key's current platform decides, so changing a key's platform
 * moves its past requests too.
 *
 * A correlated EXISTS on the key's own id and tenant: Postgres turns it into a
 * semi-join on the agents primary key. The former `agent_id IN (SELECT ... FROM
 * agents WHERE agent_platform = ANY(...))` scanned every tenant's keys.
 */
export function platformPredicate(alias: string, parameter: string): string {
  return `EXISTS (SELECT 1 FROM agents pf WHERE pf.id = ${alias}.agent_id AND pf.tenant_id = ${alias}.tenant_id AND pf.agent_platform = ANY(${parameter}::text[]))`;
}

/** Alias of the agents row joined by {@link platformSeriesJoin}. */
export const PLATFORM_SERIES_ALIAS = 'ps';

/**
 * Join condition of the key of `alias` for {@link platformSeriesKey}, scoped to
 * the row's tenant (`tenant` is a column or a bound parameter), so a row whose
 * key belongs to another tenant falls under `__none__`.
 */
export function platformSeriesJoinCondition(alias: string, tenant = `${alias}.tenant_id`): string {
  return `${PLATFORM_SERIES_ALIAS}.id = ${alias}.agent_id AND ${PLATFORM_SERIES_ALIAS}.tenant_id = ${tenant}`;
}

/** Raw-SQL LEFT JOIN of the row's key, which {@link platformSeriesKey} reads. */
export function platformSeriesJoin(alias: string, tenant?: string): string {
  return `LEFT JOIN agents ${PLATFORM_SERIES_ALIAS} ON ${platformSeriesJoinCondition(alias, tenant)}`;
}

/**
 * Series key when a chart groups by platform: `v:` and the platform of the
 * row's key (its current one), or `__none__` for a key without a platform.
 * Reads the key joined by {@link platformSeriesJoin}: a join, not a scalar
 * subquery evaluated once per row.
 */
export function platformSeriesKey(): string {
  return `COALESCE('${TAG_SERIES_VALUE_PREFIX}' || ${PLATFORM_SERIES_ALIAS}.agent_platform, '${NO_TAG_SERIES_KEY}')`;
}
