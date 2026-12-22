import {
  PLATFORM_FILTER_KEY,
  PLATFORM_LABELS,
  tagFilterValues,
  type AgentPlatform,
  type TagFilters,
  type Tags,
} from 'manifest-shared';
import type { ViewColumn } from './api/list-views.js';

/** A column that shows the value of one tag name: `tag:<name>`. */
export const TAG_COLUMN_PREFIX = 'tag:';
/** The key's platform, shown and filtered like a tag. */
export const PLATFORM_COLUMN_ID = 'platform';
/** The chips of every tag that has no column of its own. */
export const TAGS_COLUMN_ID = 'tags';
/** A default view gives a column to at most this many tag names. */
export const MAX_DEFAULT_TAG_COLUMNS = 4;
/** A tag name gets a default column when at least this many keys carry it. */
export const MIN_KEYS_FOR_DEFAULT_COLUMN = 2;

export function tagColumnId(name: string): string {
  return `${TAG_COLUMN_PREFIX}${name}`;
}

/** The tag name a column shows, or null when it is not a tag column. */
export function tagNameOfColumn(id: string): string | null {
  return id.startsWith(TAG_COLUMN_PREFIX) ? id.slice(TAG_COLUMN_PREFIX.length) : null;
}

/** The filter name a column filters on: its tag name, the platform key, or null. */
export function columnFilterName(id: string): string | null {
  return id === PLATFORM_COLUMN_ID ? PLATFORM_FILTER_KEY : tagNameOfColumn(id);
}

/** What a list offers: its built-in columns, and the ones that cannot be hidden. */
export interface ListColumns {
  /** Built-in column ids in their default order, the Tags column included. */
  base: string[];
  /** Heading of each built-in column. */
  labels: Record<string, string>;
  /** Columns that always show (the key of a key, the status of a request). */
  locked: string[];
}

/** The heading a column has until it is renamed. */
export function defaultColumnLabel(id: string, list: ListColumns): string {
  if (id === PLATFORM_COLUMN_ID) return 'Platform';
  return tagNameOfColumn(id) ?? list.labels[id] ?? id;
}

/** How many keys carry each tag name. */
export function tagUsage(keys: ReadonlyArray<{ tags?: Tags | null }>): Map<string, number> {
  const usage = new Map<string, number>();
  for (const key of keys) {
    for (const name of Object.keys(key.tags ?? {})) usage.set(name, (usage.get(name) ?? 0) + 1);
  }
  return usage;
}

/** The tag names a default view gives a column to: the most used ones first. */
export function defaultTagNames(usage: Map<string, number>): string[] {
  return [...usage.entries()]
    .filter(([, count]) => count >= MIN_KEYS_FOR_DEFAULT_COLUMN)
    .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .slice(0, MAX_DEFAULT_TAG_COLUMNS)
    .map(([name]) => name);
}

/**
 * The columns of a list nobody arranged: its built-in ones, with the platform
 * and the most used tag names placed right before the Tags column.
 */
export function defaultView(
  list: ListColumns,
  tagNames: string[],
  platform: boolean,
): ViewColumn[] {
  const extra = [...(platform ? [PLATFORM_COLUMN_ID] : []), ...tagNames.map(tagColumnId)];
  const at = list.base.indexOf(TAGS_COLUMN_ID);
  const ids =
    at === -1
      ? [...list.base, ...extra]
      : [...list.base.slice(0, at), ...extra, ...list.base.slice(at)];
  return ids.map((id) => ({ id }));
}

function isKnownColumn(id: string, list: ListColumns): boolean {
  return id === PLATFORM_COLUMN_ID || tagNameOfColumn(id) !== null || list.base.includes(id);
}

/**
 * The columns to show: the saved ones when there are some, the default ones
 * otherwise. A saved id the list no longer has is skipped, and a locked column
 * a saved view lacks comes back first.
 */
export function resolveView(
  saved: ViewColumn[] | null | undefined,
  fallback: ViewColumn[],
  list: ListColumns,
): ViewColumn[] {
  if (!saved) return fallback;
  const kept = saved.filter((column) => isKnownColumn(column.id, list));
  const missing = list.locked.filter((id) => !kept.some((column) => column.id === id));
  return [...missing.map((id) => ({ id })), ...kept];
}

/** The tag names that have their own column. */
export function columnTagNames(view: ViewColumn[]): string[] {
  return view.flatMap((column) => tagNameOfColumn(column.id) ?? []);
}

/** The tags left for the Tags column: the ones without a column of their own. */
export function restTags(tags: Tags | null | undefined, view: ViewColumn[]): Tags {
  const own = new Set(columnTagNames(view));
  return Object.fromEntries(Object.entries(tags ?? {}).filter(([name]) => !own.has(name)));
}

/** The view with `id` moved one place to the left (-1) or to the right (1). */
export function moveColumn(view: ViewColumn[], id: string, delta: -1 | 1): ViewColumn[] {
  const from = view.findIndex((column) => column.id === id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= view.length) return view;
  const next = [...view];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** The view with `id` moved to the place `targetId` holds. */
export function moveColumnTo(view: ViewColumn[], id: string, targetId: string): ViewColumn[] {
  const from = view.findIndex((column) => column.id === id);
  const to = view.findIndex((column) => column.id === targetId);
  if (from === -1 || to === -1 || from === to) return view;
  const next = [...view];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

export function hideColumn(view: ViewColumn[], id: string): ViewColumn[] {
  return view.filter((column) => column.id !== id);
}

/**
 * The view with `id` added. A tag or platform column lands right before the
 * Tags column, with the other tag columns; a built-in one lands at the end.
 */
export function showColumn(view: ViewColumn[], id: string): ViewColumn[] {
  if (view.some((column) => column.id === id)) return view;
  const at = view.findIndex((column) => column.id === TAGS_COLUMN_ID);
  if (columnFilterName(id) === null || at === -1) return [...view, { id }];
  return [...view.slice(0, at), { id }, ...view.slice(at)];
}

/**
 * The view with the heading of `id` changed; a blank heading restores the
 * default one. The same view comes back when the heading does not change, so a
 * rename that was opened and left alone saves nothing.
 */
export function renameColumn(view: ViewColumn[], id: string, label: string): ViewColumn[] {
  const next = label.trim() || undefined;
  const current = view.find((column) => column.id === id);
  if (!current || current.label === next) return view;
  return view.map((column) =>
    column === current ? (next ? { id, label: next } : { id }) : column,
  );
}

/** One entry of the Columns menu. */
export interface ColumnChoice {
  id: string;
  label: string;
  visible: boolean;
  locked: boolean;
}

/**
 * Every column the list can show: the visible ones in their order, then the
 * hidden built-in ones, the platform, and the tag names without a column.
 */
export function columnChoices(
  view: ViewColumn[],
  list: ListColumns,
  tagNames: string[],
  platform: boolean,
): ColumnChoice[] {
  const shown = new Set(view.map((column) => column.id));
  const hidden = [
    ...list.base,
    ...(platform ? [PLATFORM_COLUMN_ID] : []),
    ...[...tagNames].sort().map(tagColumnId),
  ].filter((id) => !shown.has(id));
  return [
    ...view.map((column) => ({
      id: column.id,
      label: column.label ?? defaultColumnLabel(column.id, list),
      visible: true,
      locked: list.locked.includes(column.id),
    })),
    ...hidden.map((id) => ({
      id,
      label: defaultColumnLabel(id, list),
      visible: false,
      locked: false,
    })),
  ];
}

/** The label of a platform id: its name when it is a known one. */
export function platformLabel(platform: string): string {
  return Object.hasOwn(PLATFORM_LABELS, platform)
    ? PLATFORM_LABELS[platform as AgentPlatform]
    : platform;
}

/** The filter cut in two: the names a visible column filters on, and the rest. */
export function splitFilters(
  filters: TagFilters,
  view: ViewColumn[],
): { column: TagFilters; rest: TagFilters } {
  const names = new Set(view.flatMap((column) => columnFilterName(column.id) ?? []));
  const column: TagFilters = {};
  const rest: TagFilters = {};
  for (const [name, value] of Object.entries(filters)) {
    (names.has(name) ? column : rest)[name] = value;
  }
  return { column, rest };
}

/**
 * True when a key passes the filter: for every name, the key carries one of
 * the picked values (values of one name combine with OR, names with AND).
 */
export function keyMatchesFilters(
  key: { tags?: Tags | null; agent_platform?: string | null },
  filters: TagFilters,
): boolean {
  return Object.entries(filters).every(([name, picked]) => {
    const value = name === PLATFORM_FILTER_KEY ? key.agent_platform : key.tags?.[name];
    return value != null && tagFilterValues(picked).includes(value);
  });
}

/** The values the keys carry for one filter name, sorted. */
export function keyFilterValues(
  keys: ReadonlyArray<{ tags?: Tags | null; agent_platform?: string | null }>,
  name: string,
): string[] {
  const values = keys.flatMap((key) =>
    name === PLATFORM_FILTER_KEY ? (key.agent_platform ?? []) : (key.tags?.[name] ?? []),
  );
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}
