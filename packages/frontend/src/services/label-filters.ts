import { LABEL_FILTER_PARAM_PREFIX, NO_LABEL_SERIES_KEY, type Labels } from 'manifest-shared';

/** How the chart names the series of requests that carry no value for the grouped name. */
export const NO_LABEL_DISPLAY = 'no label';
/** Neutral grey of the "no label" series (a canvas color, so no CSS variable). */
export const NO_LABEL_COLOR = '#9CA3AF';

/** The query params of a label filter: `{ "label.project": "website" }`. */
export function labelFilterParams(labelFilters?: Labels | null): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(labelFilters ?? {})) {
    params[`${LABEL_FILTER_PARAM_PREFIX}${name}`] = value;
  }
  return params;
}

/**
 * The label filters a page URL carries as `label.<name>=<value>`. A name sent
 * twice keeps its first value; an empty name or value is ignored.
 */
export function readLabelFilters(
  searchParams: Record<string, string | string[] | undefined>,
): Labels {
  const labelFilters: Labels = {};
  for (const [key, raw] of Object.entries(searchParams)) {
    if (!key.startsWith(LABEL_FILTER_PARAM_PREFIX)) continue;
    const name = key.slice(LABEL_FILTER_PARAM_PREFIX.length);
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (!name || !value) continue;
    labelFilters[name] = value;
  }
  return labelFilters;
}

/**
 * The search-param patch that turns `current` into `next`: every name of
 * `current` missing from `next` is cleared, every pair of `next` is set.
 */
export function labelFilterSearchPatch(
  current: Labels,
  next: Labels,
): Record<string, string | undefined> {
  const patch: Record<string, string | undefined> = {};
  for (const name of Object.keys(current)) {
    patch[`${LABEL_FILTER_PARAM_PREFIX}${name}`] = undefined;
  }
  return { ...patch, ...labelFilterParams(next) };
}

/** A stable string for resource keys, so a filter change refetches. */
export function labelFiltersKey(labelFilters: Labels): string {
  return Object.entries(labelFilters)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

/** The display name of a label-value series: "__none__" reads "no label". */
export function labelSeriesDisplayName(key: string): string {
  return key === NO_LABEL_SERIES_KEY ? NO_LABEL_DISPLAY : key;
}
