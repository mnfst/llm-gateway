/**
 * The layout of a dashboard page (the global Overview, the Overview of a
 * key): which blocks it shows, in which order and how wide.
 *
 * A page is a grid of 12 columns. Its blocks flow in reading order, each as
 * wide as its `span`, and wrap to the next line when the line is full; a
 * block is as tall as its content. What is saved is an arrangement (every
 * block in order with its width, and the hidden ids), so a hidden block keeps
 * its place and its width. The dashboard, the CLI and the MCP server all read
 * and change a layout through these functions.
 */

/**
 * `overview`: the global Overview. `key_overview`: the Overview of a key, one
 * layout for every key. `model_overview`: the Usage tab of a model, one layout
 * for every model.
 */
export const PAGE_LAYOUT_IDS = ['overview', 'key_overview', 'model_overview'] as const;
export type PageLayoutId = (typeof PAGE_LAYOUT_IDS)[number];

export function isPageLayoutId(value: unknown): value is PageLayoutId {
  return (PAGE_LAYOUT_IDS as readonly unknown[]).includes(value);
}

/** The number of columns of a page; a block that spans them all is full width. */
export const PAGE_LAYOUT_COLUMNS = 12;

export interface PageBlockDefinition {
  id: string;
  /** The name the dashboard, the CLI and an agent call the block by. */
  label: string;
  /** Its width, in columns, on a page nobody arranged. */
  span: number;
  /** The narrowest it stays readable at. */
  minSpan: number;
}

export interface PageLayoutDefinition {
  /** The blocks of the page in their default order. */
  blocks: readonly PageBlockDefinition[];
}

export const PAGE_LAYOUT_DEFINITIONS: Record<PageLayoutId, PageLayoutDefinition> = {
  overview: {
    blocks: [
      { id: 'stats', label: 'Reliability figures', span: 12, minSpan: 4 },
      { id: 'chart', label: 'Usage chart', span: 12, minSpan: 6 },
      { id: 'recent_requests', label: 'Recent Requests', span: 12, minSpan: 4 },
      { id: 'model_usage', label: 'Model usage', span: 12, minSpan: 4 },
      { id: 'providers', label: 'Provider connections', span: 12, minSpan: 4 },
      { id: 'keys', label: 'Keys', span: 12, minSpan: 4 },
    ],
  },
  key_overview: {
    blocks: [
      { id: 'stats', label: 'Reliability figures', span: 12, minSpan: 4 },
      { id: 'chart', label: 'Usage chart', span: 12, minSpan: 6 },
      { id: 'recent_requests', label: 'Recent Requests', span: 12, minSpan: 4 },
      { id: 'model_usage', label: 'Model usage', span: 12, minSpan: 4 },
    ],
  },
  model_overview: {
    blocks: [
      { id: 'stats', label: 'Usage figures', span: 12, minSpan: 4 },
      { id: 'chart', label: 'Usage chart', span: 12, minSpan: 6 },
      { id: 'keys', label: 'Keys', span: 12, minSpan: 4 },
    ],
  },
};

/** One block of a page: its id and its width in columns. */
export interface PageBlock {
  id: string;
  span: number;
}

/** What an account saved for a page. No saved layout means nobody arranged it. */
export interface SavedPageLayout {
  /** Every block in the order the account chose, with its width; hidden ones keep their place. */
  blocks: PageBlock[];
  /** The blocks the account does not want to see. */
  hidden: string[];
}

export interface ResolvedPageLayout {
  /** The blocks the page shows, in order. */
  blocks: PageBlock[];
  /** The blocks it can show and does not. */
  hidden: PageBlock[];
}

function definitionOf(definition: PageLayoutDefinition, id: string) {
  return definition.blocks.find((block) => block.id === id);
}

/** The name of a block; an unknown id reads as itself. */
export function pageBlockLabel(definition: PageLayoutDefinition, id: string): string {
  return definitionOf(definition, id)?.label ?? id;
}

/** A width a block can take: a whole number of columns, from its narrowest to the full page. */
export function isPageBlockSpan(
  definition: PageLayoutDefinition,
  id: string,
  span: unknown,
): span is number {
  const block = definitionOf(definition, id);
  return (
    block !== undefined &&
    typeof span === 'number' &&
    Number.isInteger(span) &&
    span >= block.minSpan &&
    span <= PAGE_LAYOUT_COLUMNS
  );
}

/**
 * Every block of the page in the saved order, each once. A saved block the
 * page no longer has is dropped, a width it cannot take falls back to the
 * default one, and a block the page gained since goes after the block that
 * precedes it by default.
 */
function arrangement(definition: PageLayoutDefinition, saved: SavedPageLayout | null): PageBlock[] {
  const order: PageBlock[] = [];
  for (const block of saved?.blocks ?? []) {
    const known = definitionOf(definition, block.id);
    if (!known || order.some((entry) => entry.id === block.id)) continue;
    order.push({
      id: block.id,
      span: isPageBlockSpan(definition, block.id, block.span) ? block.span : known.span,
    });
  }
  definition.blocks.forEach((block, index) => {
    if (order.some((entry) => entry.id === block.id)) return;
    const previous = definition.blocks[index - 1];
    const at = previous ? order.findIndex((entry) => entry.id === previous.id) + 1 : 0;
    order.splice(at, 0, { id: block.id, span: block.span });
  });
  return order;
}

function hiddenIds(definition: PageLayoutDefinition, saved: SavedPageLayout | null): string[] {
  const known = (saved?.hidden ?? []).filter((id) => definitionOf(definition, id) !== undefined);
  return [...new Set(known)].sort();
}

/** The saved layout with every block of the page in it, as it is stored and compared. */
export function normalizePageLayout(
  definition: PageLayoutDefinition,
  saved: SavedPageLayout | null,
): SavedPageLayout {
  return { blocks: arrangement(definition, saved), hidden: hiddenIds(definition, saved) };
}

/** What the page shows and what it hides. */
export function resolvePageLayout(
  definition: PageLayoutDefinition,
  saved: SavedPageLayout | null,
): ResolvedPageLayout {
  const { blocks, hidden } = normalizePageLayout(definition, saved);
  return {
    blocks: blocks.filter((block) => !hidden.includes(block.id)),
    hidden: blocks.filter((block) => hidden.includes(block.id)),
  };
}

/**
 * The blocks a person or an agent may mean: an id (`model_usage`) names one
 * for sure, otherwise its name whatever the case (`model usage`).
 */
export function matchPageBlockRef(definition: PageLayoutDefinition, ref: string): string[] {
  const wanted = ref.trim();
  if (definitionOf(definition, wanted)) return [wanted];
  const lower = wanted.toLowerCase();
  return definition.blocks
    .filter((block) => block.label.toLowerCase() === lower)
    .map((block) => block.id);
}

export type PageLayoutParseResult =
  { saved: SavedPageLayout; error?: undefined } | { error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A whole layout as a client sends it (the dashboard's Save), checked: every
 * block known and named once, every width one the block can take. A block left
 * out keeps its default place.
 */
export function parsePageLayout(
  definition: PageLayoutDefinition,
  input: unknown,
): PageLayoutParseResult {
  if (!isRecord(input) || !Array.isArray(input.blocks)) {
    return { error: 'A layout is { blocks: [{ id, span }], hidden: [id] }.' };
  }
  const blocks: PageBlock[] = [];
  for (const entry of input.blocks as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string') {
      return { error: 'Every block of a layout is { id, span }.' };
    }
    const known = definitionOf(definition, entry.id);
    if (!known) return { error: `There is no block "${entry.id}" on this page.` };
    if (blocks.some((block) => block.id === entry.id)) {
      return { error: `The block "${entry.id}" is listed twice.` };
    }
    if (!isPageBlockSpan(definition, entry.id, entry.span)) return { error: spanError(known) };
    blocks.push({ id: entry.id, span: entry.span });
  }
  const hidden = input.hidden ?? [];
  if (!Array.isArray(hidden)) return { error: 'The hidden blocks of a layout are a list of ids.' };
  for (const id of hidden as unknown[]) {
    if (typeof id !== 'string' || !definitionOf(definition, id)) {
      return { error: `There is no block "${String(id)}" on this page.` };
    }
  }
  return { saved: normalizePageLayout(definition, { blocks, hidden: hidden as string[] }) };
}

function spanError(block: PageBlockDefinition): string {
  return `The "${block.label}" block is ${block.minSpan} to ${PAGE_LAYOUT_COLUMNS} columns wide.`;
}

export const PAGE_LAYOUT_ACTIONS = ['hide', 'show', 'move', 'resize'] as const;
export const PAGE_LAYOUT_POSITIONS = ['first', 'last'] as const;

export type PageLayoutAction =
  | { action: 'hide'; block: string }
  | { action: 'show'; block: string }
  /** The new width in columns. */
  | { action: 'resize'; block: string; span: number }
  /** Exactly one of `before`, `after` and `position`. */
  | {
      action: 'move';
      block: string;
      before?: string;
      after?: string;
      position?: (typeof PAGE_LAYOUT_POSITIONS)[number];
    };

export type PageLayoutActionResult =
  { saved: SavedPageLayout; changed: boolean; error?: undefined } | { error: string };

function noBlock(ref: string): string {
  return `There is no block "${ref}" on this page.`;
}

function moveTarget(
  order: PageBlock[],
  action: Extract<PageLayoutAction, { action: 'move' }>,
): number | string {
  const given = [action.before, action.after, action.position].filter((v) => v !== undefined);
  if (given.length !== 1) return 'A move takes exactly one of "before", "after" and "position".';
  if (action.position !== undefined) return action.position === 'first' ? 0 : order.length;
  const ref = (action.before ?? action.after)!;
  const index = order.findIndex((block) => block.id === ref);
  if (index === -1) return noBlock(ref);
  return action.before !== undefined ? index : index + 1;
}

/**
 * The saved layout once an action is applied to it. Block ids are exact here:
 * resolve what a person typed with `matchPageBlockRef` first. `changed` is
 * false when the action leaves the layout as it is, and then nothing needs saving.
 */
export function applyPageLayoutAction(
  definition: PageLayoutDefinition,
  saved: SavedPageLayout | null,
  action: PageLayoutAction,
): PageLayoutActionResult {
  const before = normalizePageLayout(definition, saved);
  const order = [...before.blocks];
  const hidden = new Set(before.hidden);
  const known = definitionOf(definition, action.block);
  if (!known) return { error: noBlock(action.block) };
  const index = order.findIndex((block) => block.id === action.block);

  if (action.action === 'hide') {
    hidden.add(action.block);
  } else if (action.action === 'show') {
    hidden.delete(action.block);
  } else if (action.action === 'resize') {
    if (!isPageBlockSpan(definition, action.block, action.span)) return { error: spanError(known) };
    order[index] = { id: action.block, span: action.span };
  } else if ((action.before ?? action.after) !== action.block) {
    // A block moved next to itself stays where it is.
    const [moved] = order.splice(index, 1);
    const target = moveTarget(order, action);
    if (typeof target === 'string') return { error: target };
    order.splice(target, 0, moved!);
  }

  const next: SavedPageLayout = { blocks: order, hidden: [...hidden].sort() };
  return { saved: next, changed: JSON.stringify(next) !== JSON.stringify(before) };
}
