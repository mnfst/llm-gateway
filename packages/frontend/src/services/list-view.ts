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
  // A failed load shows the default columns: a list never waits on its view.
  const [saved] = createResource(() => getListView(source.list).catch(() => null));
  // `undefined`: nothing changed here yet, so the loaded view stands.
  const [local, setLocal] = createSignal<ViewColumn[] | null | undefined>(undefined);
  const stored = () => (local() !== undefined ? local() : saved());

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

  const commit = (next: ViewColumn[]) => {
    if (next === view()) return;
    setLocal(next);
    // fetchMutate already reports a failure; the columns stay as arranged here.
    void saveListView(source.list, next).catch(() => undefined);
  };

  return {
    view,
    choices,
    ready: () => !saved.loading,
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
      setLocal(null);
      void resetListView(source.list).catch(() => undefined);
    },
  };
}
