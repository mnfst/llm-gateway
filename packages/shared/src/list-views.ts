/**
 * The columns of the dashboard lists (Keys, Requests).
 *
 * Every tag name is a column, and so is the key's platform, unless the account
 * hid it. What is saved is an arrangement (an order, headings, hidden ids), not
 * a list of visible columns: the view is worked out from it and from the tags
 * in use, so a tag name that appears tomorrow gets its column without anyone
 * touching the view. The dashboard, the CLI and the MCP server all read and
 * change a view through these functions.
 */

export const LIST_VIEW_IDS = ['keys', 'requests'] as const;
export type ListViewId = (typeof LIST_VIEW_IDS)[number];

export function isListViewId(value: unknown): value is ListViewId {
  return (LIST_VIEW_IDS as readonly unknown[]).includes(value);
}

/** A column that shows the value of one tag name: `tag:<name>`. */
export const TAG_COLUMN_PREFIX = 'tag:';
/** The key's platform, shown and filtered like a tag. */
export const PLATFORM_COLUMN_ID = 'platform';
/** The chips of the tags whose own column is hidden. Hidden until asked for. */
export const TAGS_COLUMN_ID = 'tags';
export const LIST_VIEW_LABEL_MAX_LENGTH = 40;

export function tagColumnId(name: string): string {
  return `${TAG_COLUMN_PREFIX}${name}`;
}

/** The tag name a column shows, or null when it is not a tag column. */
export function tagNameOfColumn(id: string): string | null {
  return id.startsWith(TAG_COLUMN_PREFIX) ? id.slice(TAG_COLUMN_PREFIX.length) : null;
}

/** One column: its id and, when renamed, its heading. */
export interface ListViewColumn {
  id: string;
  label?: string;
}

/** What an account saved for a list. No saved view means nobody arranged it. */
export interface SavedListView {
  /** The order the account chose, with the renamed headings. */
  columns: ListViewColumn[];
  /** The columns the account does not want to see. */
  hidden: string[];
}

export interface ListViewDefinition {
  /** Built-in column ids in their default order. */
  base: readonly string[];
  /** Heading of each built-in column. */
  labels: Readonly<Record<string, string>>;
  /** Columns that always show (the key of a key, the status of a request). */
  locked: readonly string[];
  /** Columns hidden until the account shows them. */
  defaultHidden: readonly string[];
}

export const LIST_VIEW_DEFINITIONS: Record<ListViewId, ListViewDefinition> = {
  keys: {
    base: ['key', TAGS_COLUMN_ID, 'requests', 'tokens', 'cost', 'last_active'],
    labels: {
      key: 'Key',
      [TAGS_COLUMN_ID]: 'Tags',
      requests: 'Requests',
      tokens: 'Tokens',
      cost: 'Cost',
      last_active: 'Last active',
    },
    locked: ['key'],
    defaultHidden: [TAGS_COLUMN_ID],
  },
  requests: {
    base: [
      'status',
      'date',
      'agent',
      TAGS_COLUMN_ID,
      'model',
      'attempts',
      'selfheal',
      'message',
      'cost',
      'totalTokens',
      'input',
      'output',
      'cache',
      'duration',
    ],
    labels: {
      status: 'Status',
      date: 'Date',
      agent: 'Key',
      [TAGS_COLUMN_ID]: 'Tags',
      model: 'Model',
      attempts: 'Attempts',
      selfheal: 'Recovery attempts',
      message: 'Request',
      cost: 'Cost',
      totalTokens: 'Total Tokens',
      input: 'Input',
      output: 'Output',
      cache: 'Cache',
      duration: 'Latency',
    },
    locked: ['status'],
    defaultHidden: [TAGS_COLUMN_ID],
  },
};

/** What the tenant's data offers as columns, beyond the built-in ones. */
export interface ListViewContext {
  /** Every tag name the list can show a column for. */
  tagNames: readonly string[];
  /** True when a key has a platform. */
  hasPlatform: boolean;
}

/** The heading a column has until it is renamed. */
export function defaultColumnLabel(id: string, definition: ListViewDefinition): string {
  if (id === PLATFORM_COLUMN_ID) return 'Platform';
  return tagNameOfColumn(id) ?? definition.labels[id] ?? id;
}

function isDataColumn(id: string): boolean {
  return id === PLATFORM_COLUMN_ID || tagNameOfColumn(id) !== null;
}

/**
 * Every column the list can show, in the order of a list nobody arranged: the
 * built-in ones, with the platform and one column per tag name (sorted) right
 * before the Tags column.
 */
export function availableColumnIds(
  definition: ListViewDefinition,
  context: ListViewContext,
): string[] {
  const names = [...new Set(context.tagNames)].sort((a, b) => a.localeCompare(b));
  const data = [...(context.hasPlatform ? [PLATFORM_COLUMN_ID] : []), ...names.map(tagColumnId)];
  const at = definition.base.indexOf(TAGS_COLUMN_ID);
  return at === -1
    ? [...definition.base, ...data]
    : [...definition.base.slice(0, at), ...data, ...definition.base.slice(at)];
}

/**
 * Where a column the saved order does not hold goes. A tag or platform column
 * joins the other ones, after the last of them. Any other column, and the first
 * tag column, goes after the column that precedes it in the default order.
 */
function insertIndex(order: ListViewColumn[], available: string[], at: number): number {
  if (isDataColumn(available[at]!)) {
    for (let last = order.length - 1; last >= 0; last--) {
      if (isDataColumn(order[last]!.id)) return last + 1;
    }
  }
  for (let before = at - 1; before >= 0; before--) {
    const index = order.findIndex((column) => column.id === available[before]);
    if (index !== -1) return index + 1;
  }
  return 0;
}

/**
 * The account's whole arrangement: every available column, hidden ones
 * included, and the tag or platform columns it arranged that the list cannot
 * show right now. Those keep their place and their heading, so a tag that no
 * key carries for a while comes back as the account left it.
 */
function arrangement(
  definition: ListViewDefinition,
  context: ListViewContext,
  saved: SavedListView | null,
): ListViewColumn[] {
  const available = availableColumnIds(definition, context);
  const known = new Set(available);
  const placed = new Set<string>();
  const order: ListViewColumn[] = [];
  for (const column of saved?.columns ?? []) {
    if (placed.has(column.id)) continue;
    if (!known.has(column.id) && !isDataColumn(column.id)) continue;
    placed.add(column.id);
    order.push(column.label ? { id: column.id, label: column.label } : { id: column.id });
  }
  available.forEach((id, at) => {
    if (placed.has(id)) return;
    order.splice(insertIndex(order, available, at), 0, { id });
  });
  return order;
}

/** Every available column, hidden ones included, in the account's order. */
function fullOrder(
  definition: ListViewDefinition,
  context: ListViewContext,
  saved: SavedListView | null,
): ListViewColumn[] {
  const known = new Set(availableColumnIds(definition, context));
  return arrangement(definition, context, saved).filter((column) => known.has(column.id));
}

function hiddenIds(definition: ListViewDefinition, saved: SavedListView | null): Set<string> {
  const hidden = new Set(saved ? saved.hidden : definition.defaultHidden);
  for (const id of definition.locked) hidden.delete(id);
  return hidden;
}

export interface ResolvedListView {
  /** The columns the list shows, in order. */
  columns: ListViewColumn[];
  /** The columns it can show and does not, in the order they would take. */
  hidden: ListViewColumn[];
}

/** The view of a list: what the saved arrangement and the tags in use give. */
export function resolveListView(
  definition: ListViewDefinition,
  context: ListViewContext,
  saved: SavedListView | null,
): ResolvedListView {
  const hidden = hiddenIds(definition, saved);
  const order = fullOrder(definition, context, saved);
  return {
    columns: order.filter((column) => !hidden.has(column.id)),
    hidden: order.filter((column) => hidden.has(column.id)),
  };
}

/**
 * The columns a person or an agent may mean: an id (`tag:team`, `cost`) names
 * one column for sure. Otherwise a tag name (`team`), the heading the list
 * shows (a renamed one included) or the default heading, whatever the case
 * (`last active`). More than one answer means the reference is ambiguous.
 */
export function matchColumnRef(
  definition: ListViewDefinition,
  context: ListViewContext,
  ref: string,
  saved: SavedListView | null = null,
): string[] {
  const wanted = ref.trim();
  const order = fullOrder(definition, context, saved);
  if (order.some((column) => column.id === wanted)) return [wanted];
  const lower = wanted.toLowerCase();
  return order
    .filter(
      (column) =>
        column.id === tagColumnId(wanted) ||
        column.label?.toLowerCase() === lower ||
        defaultColumnLabel(column.id, definition).toLowerCase() === lower,
    )
    .map((column) => column.id);
}

/** The one column a reference names, or null when none or several answer to it. */
export function resolveColumnRef(
  definition: ListViewDefinition,
  context: ListViewContext,
  ref: string,
  saved: SavedListView | null = null,
): string | null {
  const matches = matchColumnRef(definition, context, ref, saved);
  return matches.length === 1 ? matches[0]! : null;
}

export const LIST_VIEW_ACTIONS = ['hide', 'show', 'rename', 'move'] as const;
export const LIST_VIEW_POSITIONS = ['first', 'last'] as const;

export type ListViewAction =
  | { action: 'hide'; column: string }
  | { action: 'show'; column: string }
  /** A blank label, or the default one, restores the default heading. */
  | { action: 'rename'; column: string; label: string }
  /** Exactly one of `before`, `after` and `position`. */
  | {
      action: 'move';
      column: string;
      before?: string;
      after?: string;
      position?: (typeof LIST_VIEW_POSITIONS)[number];
    };

export type ListViewActionResult =
  { saved: SavedListView; changed: boolean; error?: undefined } | { error: string };

function noColumn(ref: string): string {
  return `There is no column "${ref}" in this list.`;
}

function moveTarget(
  order: ListViewColumn[],
  available: string[],
  action: Extract<ListViewAction, { action: 'move' }>,
): number | string {
  const given = [action.before, action.after, action.position].filter((v) => v !== undefined);
  if (given.length !== 1) return 'A move takes exactly one of "before", "after" and "position".';
  if (action.position !== undefined) return action.position === 'first' ? 0 : order.length;
  const ref = (action.before ?? action.after)!;
  if (!available.includes(ref)) return noColumn(ref);
  const index = order.findIndex((column) => column.id === ref);
  return action.before !== undefined ? index : index + 1;
}

/**
 * The saved view once an action is applied to it. Column ids are exact here:
 * resolve what a person typed with `resolveColumnRef` first. `changed` is false
 * when the action leaves the view as it is, and then nothing needs saving.
 */
export function applyListViewAction(
  definition: ListViewDefinition,
  context: ListViewContext,
  saved: SavedListView | null,
  action: ListViewAction,
): ListViewActionResult {
  const before = arrangement(definition, context, saved);
  const hiddenBefore = hiddenIds(definition, saved);
  const order = [...before];
  const hidden = new Set(hiddenBefore);
  const available = availableColumnIds(definition, context);
  const index = order.findIndex((column) => column.id === action.column);
  if (!available.includes(action.column)) return { error: noColumn(action.column) };
  const fallback = defaultColumnLabel(action.column, definition);

  if (action.action === 'hide') {
    if (definition.locked.includes(action.column)) {
      return { error: `The "${fallback}" column always shows.` };
    }
    hidden.add(action.column);
  } else if (action.action === 'show') {
    hidden.delete(action.column);
  } else if (action.action === 'rename') {
    const label = action.label.trim();
    if (label.length > LIST_VIEW_LABEL_MAX_LENGTH) {
      return { error: `A heading holds at most ${LIST_VIEW_LABEL_MAX_LENGTH} characters.` };
    }
    order[index] =
      label && label !== fallback ? { id: action.column, label } : { id: action.column };
  } else if ((action.before ?? action.after) !== action.column) {
    // A column moved next to itself stays where it is.
    const [moved] = order.splice(index, 1);
    const target = moveTarget(order, available, action);
    if (typeof target === 'string') return { error: target };
    order.splice(target, 0, moved!);
  }

  const changed =
    JSON.stringify(order) !== JSON.stringify(before) ||
    hidden.size !== hiddenBefore.size ||
    [...hidden].some((id) => !hiddenBefore.has(id));
  return { saved: { columns: order, hidden: [...hidden].sort() }, changed };
}
