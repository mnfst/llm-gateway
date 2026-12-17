import {
  PLATFORM_FILTER_KEY,
  PLATFORM_FILTER_PARAM,
  PLATFORM_LABELS,
  TAG_FILTER_PARAM_PREFIX,
  NO_TAG_SERIES_KEY,
  OTHER_TAG_SERIES_KEY,
  tagSeriesValue,
  tagFilterValues,
  validateTagFilters,
  type AgentPlatform,
  type TagFilters,
} from 'manifest-shared';

/** How the chart names the series of requests that carry no value for the grouped name. */
export const NO_TAG_DISPLAY = 'no tag';
/** Neutral grey of the "no tag" series (a canvas color, so no CSS variable). */
export const NO_TAG_COLOR = '#9CA3AF';
/** How the chart names the values beyond the 20 largest of a tag group-by, summed. */
export const OTHER_TAG_DISPLAY = 'Other';
/** Neutral grey of the "Other" series, darker than "no tag" so the two stay apart. */
export const OTHER_TAG_COLOR = '#6B7280';

/** The URL / API parameter of one filter name: `tag.<name>`, or `platform`. */
function filterParamName(name: string): string {
  return name === PLATFORM_FILTER_KEY ? PLATFORM_FILTER_PARAM : `${TAG_FILTER_PARAM_PREFIX}${name}`;
}

/** The filter name a URL parameter stands for, or null for any other parameter. */
function filterNameOf(param: string): string | null {
  if (param === PLATFORM_FILTER_PARAM) return PLATFORM_FILTER_KEY;
  return param.startsWith(TAG_FILTER_PARAM_PREFIX)
    ? param.slice(TAG_FILTER_PARAM_PREFIX.length)
    : null;
}

/**
 * The query params of a tag filter: `{ "tag.project": "website" }`, or a list
 * when several values of one name are picked (sent as a repeated param). The
 * Platform filter (PLATFORM_FILTER_KEY) is `platform`.
 */
export function tagFilterParams(tagFilters?: TagFilters | null): Record<string, string | string[]> {
  const params: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(tagFilters ?? {})) {
    params[filterParamName(name)] = typeof value === 'string' ? value : [...value];
  }
  return params;
}

export interface TagFilterState {
  /** The filters to send; empty while `error` is set. */
  tagFilters: TagFilters;
  /** The shared validator's sentence when the URL filter is invalid (LEAD-D15). */
  error: string | null;
}

/**
 * The tag filters a page URL carries as `tag.<name>=<value>` (a name repeated
 * for several values), checked with the shared validator before any call: a
 * bad name, an empty value, a value listed twice or more than 20 names give
 * `error` and no filters.
 */
export function readTagFilterState(
  searchParams: Record<string, string | string[] | undefined>,
): TagFilterState {
  // No prototype: `tag.__proto__=x` becomes an own "__proto__" name the
  // validator refuses with its sentence, instead of setting the prototype.
  const raw: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(searchParams)) {
    const name = filterNameOf(key);
    if (name === null || value === undefined) continue;
    raw[name] = value;
  }
  const error = validateTagFilters(raw);
  // A valid map holds no reserved name, so it copies safely into a plain object.
  return error ? { tagFilters: {}, error } : { tagFilters: { ...raw } as TagFilters, error: null };
}

/** The search-param patch that removes every `tag.*` and `platform` parameter, valid or not. */
export function clearTagFiltersPatch(
  searchParams: Record<string, string | string[] | undefined>,
): Record<string, undefined> {
  const patch: Record<string, undefined> = {};
  for (const key of Object.keys(searchParams)) {
    if (filterNameOf(key) !== null) patch[key] = undefined;
  }
  return patch;
}

/**
 * The search-param patch that turns `current` into `next`: every name of
 * `current` missing from `next` is cleared, every name of `next` is set (a list
 * becomes a repeated param).
 */
export function tagFilterSearchPatch(
  current: TagFilters,
  next: TagFilters,
): Record<string, string | string[] | undefined> {
  const patch: Record<string, string | string[] | undefined> = {};
  for (const name of Object.keys(current)) {
    patch[filterParamName(name)] = undefined;
  }
  return { ...patch, ...tagFilterParams(next) };
}

/**
 * The filters as a query-string suffix, `&tag.project=a&tag.project=b`, or ''
 * with none: a link into the Requests log keeps the page's filters, so it
 * lists the requests the chart counted.
 */
export function tagFilterQuery(tagFilters: TagFilters): string {
  const query = new URLSearchParams();
  for (const [param, value] of Object.entries(tagFilterParams(tagFilters))) {
    for (const one of typeof value === 'string' ? [value] : value) query.append(param, one);
  }
  const text = query.toString();
  return text ? `&${text}` : '';
}

/** A stable string for resource keys, so a filter change refetches. */
export function tagFiltersKey(tagFilters: TagFilters): string {
  return Object.entries(tagFilters)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([name, value]) =>
      tagFilterValues(value)
        .sort()
        .map((one) => `${name}=${one}`),
    )
    .join('&');
}

/** Names a tag value cannot show as bare: the chart row's bucket columns and "no tag". */
const RESERVED_SERIES_DISPLAY = new Set(['hour', 'date', NO_TAG_DISPLAY, OTHER_TAG_DISPLAY]);

/**
 * The display name of a tag-group series. "__none__" reads "no tag",
 * "__other__" reads "Other", and "v:<value>" reads the value; a value that
 * would collide with a bucket column, "no tag" or "Other", or that starts with
 * a quote, is shown in quotes, so every series keeps its own column (`Other`
 * reads `"Other"`, the value `"Other"` reads `""Other""`).
 */
export function tagSeriesDisplayName(key: string): string {
  if (key === NO_TAG_SERIES_KEY) return NO_TAG_DISPLAY;
  if (key === OTHER_TAG_SERIES_KEY) return OTHER_TAG_DISPLAY;
  const value = tagSeriesValue(key);
  if (value === null) return key;
  return RESERVED_SERIES_DISPLAY.has(value) || value.startsWith('"') ? `"${value}"` : value;
}

/** How the chart names the series of keys that have no platform. */
export const NO_PLATFORM_DISPLAY = 'no platform';

/**
 * The display name of a platform-group series: "v:<platform>" reads the
 * platform's name, "__none__" reads "no platform".
 */
export function platformSeriesDisplayName(key: string): string {
  if (key === NO_TAG_SERIES_KEY) return NO_PLATFORM_DISPLAY;
  const value = tagSeriesValue(key);
  if (value === null) return key;
  return Object.hasOwn(PLATFORM_LABELS, value) ? PLATFORM_LABELS[value as AgentPlatform] : value;
}

/** True for a series key of a tag group-by (a value, "no tag" or "Other"). */
export function isTagSeriesKey(key: string): boolean {
  return key === NO_TAG_SERIES_KEY || key === OTHER_TAG_SERIES_KEY || tagSeriesValue(key) !== null;
}

/**
 * The neutral colours of a value group-by, by display name: "no tag" (or "no
 * platform"), and for a tag group-by "Other". Neither is a tag value, so
 * neither has a tag page. A platform group has no "Other" series ("Other" is a
 * platform there).
 */
export function neutralSeriesColors(byPlatform: boolean): Record<string, string> {
  if (byPlatform) return { [NO_PLATFORM_DISPLAY]: NO_TAG_COLOR };
  return { [NO_TAG_DISPLAY]: NO_TAG_COLOR, [OTHER_TAG_DISPLAY]: OTHER_TAG_COLOR };
}

/**
 * The tag page of one value, `/tags/<name>/<value>`. Both parts are
 * percent-encoded, so a value with a comma, a space, a slash, a "%" or any
 * unicode character stays one path segment. A value that is exactly "." or
 * ".." cannot be a path segment (URLs resolve it, even percent-encoded), so it
 * opens the Requests log filtered on the pair instead (S5-D2).
 */
export function tagPagePath(tagName: string, tagValue: string): string {
  if (tagValue === '.' || tagValue === '..') return tagRequestsHref(tagName, tagValue);
  return `/tags/${encodeURIComponent(tagName)}/${encodeURIComponent(tagValue)}`;
}

/**
 * The tag pair of a tag page URL, from the router's raw (still encoded)
 * path segments. Null when a segment is not valid percent-encoding.
 */
export function readTagPagePair(
  rawName: string,
  rawValue: string,
): { name: string; value: string } | null {
  try {
    return { name: decodeURIComponent(rawName), value: decodeURIComponent(rawValue) };
  } catch {
    return null;
  }
}

/** The Requests log filtered on one tag pair: `/messages?tag.<name>=<value>`. */
export function tagRequestsHref(tagName: string, tagValue: string): string {
  return `/messages?${new URLSearchParams({ [`${TAG_FILTER_PARAM_PREFIX}${tagName}`]: tagValue }).toString()}`;
}
