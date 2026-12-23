import { createMemo, createSignal, onCleanup, type Accessor } from 'solid-js';
import {
  LIST_VIEW_DEFINITIONS,
  resolveListView,
  type ListViewContext,
  type SavedListView,
  type Tags,
} from 'manifest-shared';
import { getListView, type ListId, type ViewColumn } from './api/list-views.js';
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
  /** True once the saved view has loaded (or failed to). */
  ready: Accessor<boolean>;
  label: (column: ViewColumn) => string;
}

/**
 * The columns of one list, arranged for the whole account. Every tag name is a
 * column unless the account hid it, so the view follows the keys' tags even
 * after it was arranged. The dashboard only shows the view: it is arranged by
 * asking an agent (MCP) or with the CLI.
 */
export function createListView(source: ListViewSource): ListView {
  const definition = LIST_VIEW_DEFINITIONS[source.list];
  const [ready, setReady] = createSignal(false);
  const [saved, setSaved] = createSignal<SavedListView | null>(null);

  const context = createMemo<ListViewContext>(() => ({
    tagNames: tagNamesOf(source.keys(), source.extraTagNames?.()),
    hasPlatform: source.keys().some((key) => !!key.agent_platform),
  }));
  const view = createMemo(() => resolveListView(definition, context(), saved()).columns);

  // A failed load leaves the columns as they were: the default ones at first.
  const load = () =>
    getListView(source.list).then(
      (next) => {
        setSaved(next);
        setReady(true);
      },
      () => setReady(true),
    );
  void load();
  // An agent changes the view from elsewhere: it is read again when the page
  // comes back to the front, so the change shows without a reload.
  const onVisible = () => {
    if (document.visibilityState === 'visible' && ready()) void load();
  };
  document.addEventListener('visibilitychange', onVisible);
  onCleanup(() => document.removeEventListener('visibilitychange', onVisible));

  return {
    view,
    ready,
    label: (column) => column.label ?? defaultColumnLabel(column.id, definition),
  };
}
