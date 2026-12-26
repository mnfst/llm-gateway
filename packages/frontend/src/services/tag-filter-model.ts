import {
  MAX_LISTED_TAG_VALUES,
  MAX_TAG_FILTERS,
  MAX_TAG_FILTER_VALUES,
  PLATFORM_FILTER_KEY,
  PLATFORM_LABELS,
  formatTag,
  tagFilterNameCount,
  tagFilterValues,
  type AgentPlatform,
  type TagFilters,
} from 'manifest-shared';

/** One tag name of the filter and the values it can pick. */
export interface TagFilterOption {
  name: string;
  values: string[];
  /**
   * True when the name has more values than listed. GET /tags says so with
   * `value_count`; a list without it is capped when it holds the maximum.
   */
  capped?: boolean;
}

/** What the Tags filter offers: tag names and their values, and the keys' platforms. */
export interface TagFilterChoices {
  options: TagFilterOption[];
  /** Platform ids of the account's keys; the Platform entry shows when there is one. */
  platforms?: readonly string[];
}

/** The values picked for one name, whatever the filter's shape. */
export function pickedValues(filters: TagFilters, name: string): string[] {
  return tagFilterValues(filters[name]);
}

/** How many values the filter holds, across every name. */
export function totalPicked(filters: TagFilters): number {
  return Object.keys(filters).reduce((sum, name) => sum + pickedValues(filters, name).length, 0);
}

/** The label of a name: "Platform" for the Platform filter, the tag name otherwise. */
export function filterNameLabel(name: string): string {
  return name === PLATFORM_FILTER_KEY ? 'Platform' : name;
}

/** The label of a value: a platform's name for the Platform filter, the value otherwise. */
export function filterValueLabel(name: string, value: string): string {
  if (name !== PLATFORM_FILTER_KEY || !Object.hasOwn(PLATFORM_LABELS, value)) return value;
  return PLATFORM_LABELS[value as AgentPlatform];
}

/**
 * Every name the filter lists: Platform first when the keys have a platform
 * (or the URL filters on one), then the tag names, then any name the URL
 * filters on that the range no longer lists, so it can still be removed.
 */
export function filterNames(choices: TagFilterChoices, filters: TagFilters): string[] {
  const listed = choices.options.map((option) => option.name);
  const platform =
    (choices.platforms?.length ?? 0) > 0 || Object.hasOwn(filters, PLATFORM_FILTER_KEY)
      ? [PLATFORM_FILTER_KEY]
      : [];
  const extra = Object.keys(filters)
    .filter((name) => name !== PLATFORM_FILTER_KEY && !listed.includes(name))
    .sort();
  return [...platform, ...listed, ...extra];
}

/** The values of one name: the ones offered, plus picked values no longer offered. */
export function filterValues(
  choices: TagFilterChoices,
  filters: TagFilters,
  name: string,
): string[] {
  const listed =
    name === PLATFORM_FILTER_KEY
      ? [...(choices.platforms ?? [])]
      : (choices.options.find((option) => option.name === name)?.values ?? []);
  const extra = pickedValues(filters, name).filter((value) => !listed.includes(value));
  return [...listed, ...extra];
}

/**
 * True when the values listed for `name` are only the most recent ones: the
 * APIs list at most MAX_LISTED_TAG_VALUES values per name. Platform is never capped.
 */
export function valuesCapped(choices: TagFilterChoices, name: string): boolean {
  if (name === PLATFORM_FILTER_KEY) return false;
  const option = choices.options.find((candidate) => candidate.name === name);
  if (!option) return false;
  return option.capped ?? option.values.length >= MAX_LISTED_TAG_VALUES;
}

/** The filter with `name` set to `next`: one value stays a string, none removes the name. */
export function withValues(filters: TagFilters, name: string, next: string[]): TagFilters {
  const out = { ...filters };
  if (next.length === 0) delete out[name];
  else out[name] = next.length === 1 ? next[0]! : next;
  return out;
}

/** The filter with `value` of `name` picked or unpicked. */
export function toggleValue(filters: TagFilters, name: string, value: string): TagFilters {
  const current = pickedValues(filters, name);
  return withValues(
    filters,
    name,
    current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
  );
}

/** True when picking `value` would break a cap: values of one name, or names of a filter. */
export function valueDisabled(filters: TagFilters, name: string, value: string): boolean {
  const current = pickedValues(filters, name);
  if (current.includes(value)) return false;
  if (current.length >= MAX_TAG_FILTER_VALUES) return true;
  // The platform is not a tag: it does not count toward the names cap.
  if (name === PLATFORM_FILTER_KEY) return false;
  return current.length === 0 && tagFilterNameCount(filters) >= MAX_TAG_FILTERS;
}

/** The trigger text: "Tags", the one pair picked, or how many values are picked. */
export function triggerLabel(filters: TagFilters): string {
  const total = totalPicked(filters);
  if (total === 0) return 'Tags';
  if (total === 1) {
    const [name] = Object.keys(filters);
    const value = pickedValues(filters, name!)[0]!;
    return formatTag(filterNameLabel(name!), filterValueLabel(name!, value));
  }
  return `Tags: ${total} selected`;
}

/** Filter options from GET /tags: every name with its listed values. */
export function tagFilterOptionsFrom(
  summaries:
    | Array<{ name: string; value_count?: number; values: Array<{ value: string }> }>
    | null
    | undefined,
): TagFilterOption[] {
  if (!Array.isArray(summaries)) return [];
  return summaries.map((summary) => ({
    name: summary.name,
    values: summary.values.map((entry) => entry.value),
    ...(typeof summary.value_count === 'number'
      ? { capped: summary.value_count > summary.values.length }
      : {}),
  }));
}

/** The distinct platforms of a key list, in the order platforms are listed everywhere. */
export function platformsOfKeys(
  keys: ReadonlyArray<{ agent_platform?: string | null }> | null | undefined,
): string[] {
  const used = new Set((keys ?? []).map((key) => key.agent_platform).filter(Boolean));
  return Object.keys(PLATFORM_LABELS).filter((platform) => used.has(platform));
}
