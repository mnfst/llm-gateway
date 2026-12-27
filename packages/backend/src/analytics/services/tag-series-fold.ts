import {
  MAX_TAG_SERIES,
  NO_TAG_SERIES_KEY,
  OTHER_TAG_SERIES_KEY,
  PLATFORM_FILTER_KEY,
} from 'manifest-shared';

/** A pivoted chart: series keys, and one row per bucket with a column per key. */
export interface SeriesPivot {
  agents: string[];
  timeseries: Array<Record<string, number | string>>;
}

/** The three pivots of a usage chart, one per metric. */
export interface UsagePivots {
  tokenUsage: SeriesPivot;
  messageUsage: SeriesPivot;
  costUsage: SeriesPivot;
}

/** True when the series of `groupTag` are the values of a tag name (not keys, not platforms). */
function groupsByTagValue(groupTag: string | undefined): groupTag is string {
  return groupTag !== undefined && groupTag !== PLATFORM_FILTER_KEY;
}

/** The value series to keep: the `max` largest totals, ties broken by key. */
function keptSeries(pivot: SeriesPivot, max: number): Set<string> {
  const totals = pivot.agents
    .filter((key) => key !== NO_TAG_SERIES_KEY)
    .map((key) => ({
      key,
      total: pivot.timeseries.reduce((sum, row) => sum + Number(row[key] ?? 0), 0),
    }));
  totals.sort((a, b) => b.total - a.total || (a.key < b.key ? -1 : 1));
  return new Set(totals.slice(0, max).map(({ key }) => key));
}

/**
 * Cap a tag group-by pivot at `max` value series: the largest totals over the
 * range stay, `__none__` always stays, and the rest add up per bucket in
 * `__other__`. A pivot with `max` value series or fewer is returned as is.
 */
export function foldTagSeries(pivot: SeriesPivot, max: number = MAX_TAG_SERIES): SeriesPivot {
  const values = pivot.agents.filter((key) => key !== NO_TAG_SERIES_KEY);
  if (values.length <= max) return pivot;
  const kept = keptSeries(pivot, max);
  const folded = new Set(values.filter((key) => !kept.has(key)));
  const timeseries = pivot.timeseries.map((row) => {
    const out: Record<string, number | string> = {};
    let other = 0;
    for (const [column, value] of Object.entries(row)) {
      if (folded.has(column)) other += Number(value);
      else out[column] = value;
    }
    out[OTHER_TAG_SERIES_KEY] = other;
    return out;
  });
  return {
    agents: [...pivot.agents.filter((key) => !folded.has(key)), OTHER_TAG_SERIES_KEY],
    timeseries,
  };
}

/** {@link foldTagSeries} when `groupTag` groups by a tag name; any other grouping as is. */
export function foldTagGroup<T extends SeriesPivot>(
  pivot: T,
  groupTag: string | undefined,
): T | SeriesPivot {
  return groupsByTagValue(groupTag) ? foldTagSeries(pivot) : pivot;
}

/** {@link foldTagGroup} on each metric of a usage chart, each by its own totals. */
export function foldTagGroupUsage<T extends UsagePivots>(
  usage: T,
  groupTag: string | undefined,
): T {
  if (!groupsByTagValue(groupTag)) return usage;
  return {
    ...usage,
    tokenUsage: foldTagSeries(usage.tokenUsage),
    messageUsage: foldTagSeries(usage.messageUsage),
    costUsage: foldTagSeries(usage.costUsage),
  };
}
