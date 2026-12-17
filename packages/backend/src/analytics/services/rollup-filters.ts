import {
  NO_TAG_SERIES_KEY,
  PLATFORM_FILTER_KEY,
  TAG_SERIES_VALUE_PREFIX,
  tagFilterValues,
  type TagFilters,
} from 'manifest-shared';
import type { AgentUsageDailyRow } from './agent-usage-daily.service';

/**
 * True when the agent_usage_daily rollup can answer a filter: none, or a
 * platform filter only. The rollup has no tag dimension, but a platform is a
 * property of the key and every rollup row carries its key's current platform.
 */
export function rollupServesFilters(tagFilters: TagFilters | undefined): boolean {
  return Object.keys(tagFilters ?? {}).every((name) => name === PLATFORM_FILTER_KEY);
}

/**
 * The rollup rows of the keys the platform filter keeps (every row without
 * one). Same rule as the raw path's platform predicate: the key's current
 * platform is one of the values, so a key without a platform never matches.
 */
export function keepRollupPlatforms<T extends Pick<AgentUsageDailyRow, 'agent_platform'>>(
  rows: T[],
  tagFilters: TagFilters | undefined,
): T[] {
  const platforms = tagFilters?.[PLATFORM_FILTER_KEY];
  if (platforms === undefined) return rows;
  const kept = new Set(tagFilterValues(platforms));
  return rows.filter((row) => !!row.agent_platform && kept.has(row.agent_platform));
}

/** True when the rollup can answer a series query: no tag name filtered or grouped. */
export function rollupServesSeries(tagOptions: {
  tagFilters?: TagFilters;
  groupTag?: string;
}): boolean {
  return (
    rollupServesFilters(tagOptions.tagFilters) &&
    (tagOptions.groupTag === undefined || tagOptions.groupTag === PLATFORM_FILTER_KEY)
  );
}

type DailySeriesCell = {
  date: string;
  agent_name: string;
  tokens: number;
  messages: number;
  cost: number;
};

/**
 * The rollup rows of a series query, keyed like the raw query: by key name,
 * or by platform (`v:<platform>`, `__none__` for none) when grouped by it,
 * keeping only the keys of the platform filter. Rows of one day and series add up.
 */
export function dailySeriesRows(
  rows: AgentUsageDailyRow[],
  tagOptions: { tagFilters?: TagFilters; groupTag?: string },
): DailySeriesCell[] {
  const byPlatform = tagOptions.groupTag === PLATFORM_FILTER_KEY;
  const cells = new Map<string, DailySeriesCell>();
  for (const row of keepRollupPlatforms(rows, tagOptions.tagFilters)) {
    const key = byPlatform
      ? row.agent_platform
        ? `${TAG_SERIES_VALUE_PREFIX}${row.agent_platform}`
        : NO_TAG_SERIES_KEY
      : String(row.agent_name);
    const id = `${row.day}\u0000${key}`;
    const cell = cells.get(id) ?? {
      date: row.day,
      agent_name: key,
      tokens: 0,
      messages: 0,
      cost: 0,
    };
    cell.tokens += Number(row.input_tokens) + Number(row.output_tokens);
    cell.messages += Number(row.request_count);
    cell.cost += Number(row.cost_usd);
    cells.set(id, cell);
  }
  return [...cells.values()];
}
