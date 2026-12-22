import { createMemo, createResource, createSignal, type Accessor } from 'solid-js';
import type { Tags } from 'manifest-shared';
import {
  getListView,
  resetListView,
  saveListView,
  type ListId,
  type ViewColumn,
} from './api/list-views.js';
import {
  columnChoices,
  defaultColumnLabel,
  defaultTagNames,
  defaultView,
  hideColumn,
  moveColumn,
  moveColumnTo,
  renameColumn,
  resolveView,
  showColumn,
  tagUsage,
  type ColumnChoice,
  type ListColumns,
} from './list-view-model.js';

type KeyLike = { tags?: Tags | null; agent_platform?: string | null };

export interface ListViewSource {
  list: ListId;
  columns: ListColumns;
  /** The account's keys: their tags and platforms decide the default columns. */
  keys: Accessor<ReadonlyArray<KeyLike>>;
  /** Tag names the keys no longer carry but the list still holds (past requests). */
  extraTagNames?: Accessor<string[]>;
}

export interface ListView {
  /** The visible columns, in order. */
  view: Accessor<ViewColumn[]>;
  /** Every column the list can show, for the Columns menu. */
  choices: Accessor<ColumnChoice[]>;
  /** True once the saved view has loaded (or failed to). */
  ready: Accessor<boolean>;
  /**
   * True when the columns can be arranged: the saved view has loaded. While it
   * loads, and after a failed load, a change would save the default columns
   * over an arrangement nobody saw, so the list is read-only.
   */
  editable: Accessor<boolean>;
  /** True when the account arranged the columns itself. */
  customized: Accessor<boolean>;
  label: (column: ViewColumn) => string;
  defaultLabel: (id: string) => string;
  isLocked: (id: string) => boolean;
  move: (id: string, delta: -1 | 1) => void;
  moveTo: (id: string, targetId: string) => void;
  hide: (id: string) => void;
  show: (id: string) => void;
  rename: (id: string, label: string) => void;
  reset: () => void;
}

/**
 * The columns of one list, saved for the whole account. Until someone arranges
 * them the list shows its default columns, which follow the keys' tags; the
 * first change saves the arrangement, and a reset drops it.
 */
export function createListView(source: ListViewSource): ListView {
  // A failed load shows the default columns too, but is not "no saved view":
  // the account may have one, so the list stays read-only (see `editable`).
  const [saved] = createResource(() =>
    getListView(source.list).then(
      (columns) => ({ ok: true as const, columns }),
      () => ({ ok: false as const }),
    ),
  );
  const editable = () => saved()?.ok === true;
  // `undefined`: nothing changed here yet, so the loaded view stands.
  const [local, setLocal] = createSignal<ViewColumn[] | null | undefined>(undefined);
  const stored = () => {
    if (local() !== undefined) return local();
    const loaded = saved();
    return loaded?.ok ? loaded.columns : null;
  };

  const usage = createMemo(() => tagUsage(source.keys()));
  const hasPlatform = () => source.keys().some((key) => !!key.agent_platform);
  const fallback = createMemo(() =>
    defaultView(source.columns, defaultTagNames(usage()), hasPlatform()),
  );
  const view = createMemo(() => resolveView(stored(), fallback(), source.columns));
  const tagNames = () => [...new Set([...usage().keys(), ...(source.extraTagNames?.() ?? [])])];
  const choices = createMemo(() =>
    columnChoices(view(), source.columns, tagNames(), hasPlatform()),
  );

  // One request at a time, and only the latest arrangement waits behind it:
  // two quick changes sent side by side could land in the wrong order and leave
  // the server on the older one. `null` is a reset.
  let sending = false;
  let waiting: { columns: ViewColumn[] | null } | undefined;
  const send = async (columns: ViewColumn[] | null) => {
    try {
      await (columns ? saveListView(source.list, columns) : resetListView(source.list));
    } catch {
      // fetchMutate already reported it; the columns stay as arranged here.
    }
  };
  const enqueue = (columns: ViewColumn[] | null) => {
    waiting = { columns };
    if (sending) return;
    sending = true;
    void (async () => {
      while (waiting) {
        const next = waiting;
        waiting = undefined;
        await send(next.columns);
      }
      sending = false;
    })();
  };

  const commit = (next: ViewColumn[]) => {
    if (!editable() || next === view()) return;
    setLocal(next);
    enqueue(next);
  };

  return {
    view,
    choices,
    ready: () => !saved.loading,
    editable,
    customized: () => !!stored(),
    label: (column) => column.label ?? defaultColumnLabel(column.id, source.columns),
    defaultLabel: (id) => defaultColumnLabel(id, source.columns),
    isLocked: (id) => source.columns.locked.includes(id),
    move: (id, delta) => commit(moveColumn(view(), id, delta)),
    moveTo: (id, targetId) => commit(moveColumnTo(view(), id, targetId)),
    hide: (id) => commit(hideColumn(view(), id)),
    show: (id) => commit(showColumn(view(), id)),
    rename: (id, label) => commit(renameColumn(view(), id, label)),
    reset: () => {
      if (!editable()) return;
      setLocal(null);
      enqueue(null);
    },
  };
}
