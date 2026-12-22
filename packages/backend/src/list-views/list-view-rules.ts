import { validateTagName } from 'manifest-shared';
import type { ListViewColumn } from '../entities/list-view.entity';

/** The dashboard lists whose columns can be chosen. */
export const LIST_IDS = ['keys', 'requests'] as const;
export type ListId = (typeof LIST_IDS)[number];

/** A column id that shows the values of one tag name: `tag:<name>`. */
export const TAG_COLUMN_PREFIX = 'tag:';
export const MAX_LIST_VIEW_COLUMNS = 60;
export const LIST_VIEW_LABEL_MAX_LENGTH = 40;
/** A built-in column: `key`, `cost`, `last_active`, `totalTokens`... */
const BUILT_IN_COLUMN_ID = /^[a-z][a-zA-Z_]{0,39}$/;

export function isListId(value: string): value is ListId {
  return (LIST_IDS as readonly string[]).includes(value);
}

/**
 * What is wrong with a view's columns, or null. The backend does not know
 * which built-in columns a list has (the dashboard owns them and skips an id
 * it does not know), so it checks the shape only: a built-in id or a valid
 * tag name, no id twice.
 */
export function validateListViewColumns(columns: ListViewColumn[]): string | null {
  const seen = new Set<string>();
  for (const column of columns) {
    if (seen.has(column.id)) return `The column "${column.id}" is listed twice.`;
    seen.add(column.id);
    if (column.id.startsWith(TAG_COLUMN_PREFIX)) {
      const problem = validateTagName(column.id.slice(TAG_COLUMN_PREFIX.length));
      if (problem) return problem;
    } else if (!BUILT_IN_COLUMN_ID.test(column.id)) {
      return `"${column.id}" is not a column id.`;
    }
  }
  return null;
}

/** The columns as stored: a blank heading is no heading, headings are trimmed. */
export function normalizeListViewColumns(columns: ListViewColumn[]): ListViewColumn[] {
  return columns.map((column) => {
    const label = column.label?.trim();
    return label ? { id: column.id, label } : { id: column.id };
  });
}
