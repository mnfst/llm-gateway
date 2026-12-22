import {
  PLATFORM_FILTER_KEY,
  PLATFORM_LABELS,
  tagFilterValues,
  type AgentPlatform,
  type TagFilters,
  type Tags,
} from 'manifest-shared';
import {
  PLATFORM_COLUMN_ID,
  defaultColumnLabel,
  tagNameOfColumn,
  type ListViewDefinition,
  type ResolvedListView,
} from 'manifest-shared';
import type { ViewColumn } from './api/list-views.js';

// The rules of a view (which columns exist, in which order, what an action
// does) live in manifest-shared, with the backend, the CLI and the MCP server.
// This file holds what only the dashboard needs: filters, cells, menus.
export {
  PLATFORM_COLUMN_ID,
  TAGS_COLUMN_ID,
  TAG_COLUMN_PREFIX,
  defaultColumnLabel,
  tagColumnId,
  tagNameOfColumn,
} from 'manifest-shared';

/** The filter name a column filters on: its tag name, the platform key, or null. */
export function columnFilterName(id: string): string | null {
  return id === PLATFORM_COLUMN_ID ? PLATFORM_FILTER_KEY : tagNameOfColumn(id);
}

/** The tag names the keys carry, with any extra ones the list still holds. */
export function tagNamesOf(
  keys: ReadonlyArray<{ tags?: Tags | null }>,
  extra: readonly string[] = [],
): string[] {
  return [...new Set([...keys.flatMap((key) => Object.keys(key.tags ?? {})), ...extra])];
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

/** One entry of the Columns menu. */
export interface ColumnChoice {
  id: string;
  label: string;
  visible: boolean;
  locked: boolean;
}

/** Every column the list can show: the visible ones in their order, then the hidden ones. */
export function columnChoices(
  resolved: ResolvedListView,
  definition: ListViewDefinition,
): ColumnChoice[] {
  const choice = (column: ViewColumn, visible: boolean): ColumnChoice => ({
    id: column.id,
    label: column.label ?? defaultColumnLabel(column.id, definition),
    visible,
    locked: definition.locked.includes(column.id),
  });
  return [
    ...resolved.columns.map((column) => choice(column, true)),
    ...resolved.hidden.map((column) => choice(column, false)),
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
