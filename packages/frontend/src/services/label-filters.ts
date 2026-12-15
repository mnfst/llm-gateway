import {
  LABEL_FILTER_PARAM_PREFIX,
  NO_LABEL_SERIES_KEY,
  validateLabelFilters,
  type Labels,
} from 'manifest-shared';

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

export interface LabelFilterState {
  /** The filters to send; empty while `error` is set. */
  labelFilters: Labels;
  /** The shared validator's sentence when the URL filter is invalid (LEAD-D15). */
  error: string | null;
}

/**
 * The label filters a page URL carries as `label.<name>=<value>`, checked
 * with the shared validator before any call: a bad name, an empty value, a
 * name sent twice or more than 20 pairs give `error` and no filters.
 */
export function readLabelFilterState(
  searchParams: Record<string, string | string[] | undefined>,
): LabelFilterState {
  const raw: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(searchParams)) {
    if (!key.startsWith(LABEL_FILTER_PARAM_PREFIX) || value === undefined) continue;
    raw[key.slice(LABEL_FILTER_PARAM_PREFIX.length)] = value;
  }
  const error = validateLabelFilters(raw);
  return error ? { labelFilters: {}, error } : { labelFilters: raw as Labels, error: null };
}

/** The search-param patch that removes every `label.*` parameter, valid or not. */
export function clearLabelFiltersPatch(
  searchParams: Record<string, string | string[] | undefined>,
): Record<string, undefined> {
  const patch: Record<string, undefined> = {};
  for (const key of Object.keys(searchParams)) {
    if (key.startsWith(LABEL_FILTER_PARAM_PREFIX)) patch[key] = undefined;
  }
  return patch;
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

/**
 * The label page of one value, `/labels/<name>/<value>`. Both parts are
 * percent-encoded, so a value with a comma, a space, a slash, a "%" or any
 * unicode character stays one path segment. A value that is exactly "." or
 * ".." cannot be a path segment (URLs resolve it, even percent-encoded), so it
 * opens the Requests log filtered on the pair instead (S5-D2).
 */
export function labelPagePath(labelName: string, labelValue: string): string {
  if (labelValue === '.' || labelValue === '..') return labelRequestsHref(labelName, labelValue);
  return `/labels/${encodeURIComponent(labelName)}/${encodeURIComponent(labelValue)}`;
}

/**
 * The label pair of a label page URL, from the router's raw (still encoded)
 * path segments. Null when a segment is not valid percent-encoding.
 */
export function readLabelPagePair(
  rawName: string,
  rawValue: string,
): { name: string; value: string } | null {
  try {
    return { name: decodeURIComponent(rawName), value: decodeURIComponent(rawValue) };
  } catch {
    return null;
  }
}

/** The Requests log filtered on one label pair: `/messages?label.<name>=<value>`. */
export function labelRequestsHref(labelName: string, labelValue: string): string {
  return `/messages?${new URLSearchParams(labelFilterParams({ [labelName]: labelValue })).toString()}`;
}
