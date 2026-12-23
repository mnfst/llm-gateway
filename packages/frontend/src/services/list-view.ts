import { createMemo, createSignal, onCleanup, type Accessor } from 'solid-js';
import {
  LIST_VIEW_DEFINITIONS,
  applyListViewAction,
  resolveListView,
  type ListViewAction,
  type ListViewContext,
  type SavedListView,
  type Tags,
} from 'manifest-shared';
import { changeListView, getListView, type ListId, type ViewColumn } from './api/list-views.js';
import { defaultColumnLabel, tagNamesOf } from './list-view-model.js';

type KeyLike = { tags?: Tags | null; agent_platform?: string | null };

export interface ListViewSource {
  list: ListId;
  /** The account's keys: every tag name they carry is a column, and so is their platform. */
  keys: Accessor<ReadonlyArray<KeyLike>>;
  /** Tag names the keys no longer carry but the list still holds (past requests). */
  extraTagNames?: Accessor<string[]>;
}

export interface ListView {
  /** The visible columns, in order. */
  view: Accessor<ViewColumn[]>;
  /** The columns the list can show and does not: what the "+" heading offers. */
  hidden: Accessor<ViewColumn[]>;
  /** True once the saved view has loaded (or failed to). */
  ready: Accessor<boolean>;
  /**
   * True when the columns can be arranged: the saved view has loaded. While it
   * loads, and after a failed load, a change would be worked out from a view
   * nobody saw, so the list is read-only.
   */
  editable: Accessor<boolean>;
  label: (column: ViewColumn) => string;
  isLocked: (id: string) => boolean;
  move: (id: string, delta: -1 | 1) => void;
  hide: (id: string) => void;
  /** Brings a hidden column back, as the last column. */
  add: (id: string) => void;
}

type Loaded = { ok: true; saved: SavedListView | null } | { ok: false };

/**
 * The columns of one list, arranged for the whole account. Every tag name is a
 * column unless the account hid it, so the view follows the keys' tags even
 * after it was arranged. A change made on a heading is applied here at once and
 * sent as one action, the same the CLI and the MCP server send.
 */
export function createListView(source: ListViewSource): ListView {
  const definition = LIST_VIEW_DEFINITIONS[source.list];
  const [loaded, setLoaded] = createSignal<Loaded | undefined>(undefined);
  // `undefined`: nothing changed here since the last load, so the loaded view stands.
  const [local, setLocal] = createSignal<SavedListView | null | undefined>(undefined);
  const editable = () => loaded()?.ok === true;
  const saved = (): SavedListView | null => {
    const mine = local();
    if (mine !== undefined) return mine;
    const theirs = loaded();
    return theirs?.ok ? theirs.saved : null;
  };

  const context = createMemo<ListViewContext>(() => ({
    tagNames: tagNamesOf(source.keys(), source.extraTagNames?.()),
    hasPlatform: source.keys().some((key) => !!key.agent_platform),
  }));
  const resolved = createMemo(() => resolveListView(definition, context(), saved()));
  const view = () => resolved().columns;

  // One request at a time, in the order the changes were made: each is an
  // action on what the server holds, so none may be skipped or overtaken.
  const queue: Array<() => Promise<unknown>> = [];
  let changes = 0;
  let sending = false;
  const enqueue = (send: () => Promise<unknown>) => {
    changes++;
    queue.push(send);
    if (sending) return;
    sending = true;
    void (async () => {
      while (queue.length > 0) {
        try {
          await queue.shift()!();
        } catch {
          // fetchMutate already reported it; the columns stay as arranged here.
        }
      }
      sending = false;
    })();
  };

  // The view can change elsewhere (an agent, another tab). It is read again
  // when the page comes back to the front, unless a change is on its way.
  const load = (first: boolean) => {
    const before = changes;
    return getListView(source.list).then(
      (next) => {
        // A change made while this was on its way is newer than what it brings.
        if (sending || changes !== before) return;
        setLoaded({ ok: true, saved: next });
        setLocal(undefined);
      },
      () => {
        if (first) setLoaded({ ok: false });
      },
    );
  };
  void load(true);
  const onVisible = () => {
    if (document.visibilityState === 'visible' && loaded() !== undefined && !sending) {
      void load(false);
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  onCleanup(() => document.removeEventListener('visibilitychange', onVisible));

  const act = (action: ListViewAction) => {
    if (!editable()) return;
    const result = applyListViewAction(definition, context(), saved(), action);
    if (result.error !== undefined || !result.changed) return;
    setLocal(result.saved);
    enqueue(() => changeListView(source.list, action));
  };

  return {
    view,
    hidden: () => resolved().hidden,
    ready: () => loaded() !== undefined,
    editable,
    label: (column) => column.label ?? defaultColumnLabel(column.id, definition),
    isLocked: (id) => definition.locked.includes(id),
    // Left and right are among the visible columns: a hidden one in between is skipped.
    move: (id, delta) => {
      const neighbour = view()[view().findIndex((column) => column.id === id) + delta];
      if (!neighbour) return;
      act({
        action: 'move',
        column: id,
        ...(delta === -1 ? { before: neighbour.id } : { after: neighbour.id }),
      });
    },
    hide: (id) => act({ action: 'hide', column: id }),
    add: (id) => {
      act({ action: 'show', column: id });
      act({ action: 'move', column: id, position: 'last' });
    },
  };
}
