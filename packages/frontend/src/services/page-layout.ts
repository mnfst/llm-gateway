import { createMemo, createSignal, onCleanup, type Accessor } from 'solid-js';
import {
  PAGE_LAYOUT_COLUMNS,
  PAGE_LAYOUT_DEFINITIONS,
  applyPageLayoutAction,
  normalizePageLayout,
  pageBlockLabel,
  resolvePageLayout,
  type PageBlock,
  type PageLayoutAction,
  type PageLayoutId,
  type SavedPageLayout,
} from 'manifest-shared';
import { getPageLayout, savePageLayout } from './api/page-layouts.js';

export interface PageLayout {
  /** The blocks the page shows, in order: the draft while editing, else what is saved. */
  blocks: Accessor<PageBlock[]>;
  /** The blocks the page can show and does not: what "Add block" offers. */
  hidden: Accessor<PageBlock[]>;
  /** True when the layout can be edited: the saved one has loaded. */
  editable: Accessor<boolean>;
  /** True while the page is in "Layout customization": changes go to a draft. */
  editing: Accessor<boolean>;
  /** True when the draft differs from what is saved. */
  dirty: Accessor<boolean>;
  saving: Accessor<boolean>;
  label: (id: string) => string;
  span: (id: string) => number;
  minSpan: (id: string) => number;
  edit: () => void;
  /** Leaves the mode and drops the draft. */
  cancel: () => void;
  /** Sends the whole draft, then leaves the mode. A failed save keeps the draft open. */
  save: () => Promise<void>;
  /** Puts the draft back to the default layout; "Save" makes it hold. */
  reset: () => void;
  /** Moves a block one place among the visible ones. */
  step: (id: string, delta: -1 | 1) => void;
  /** Drops a block on another one: it takes its place. */
  drop: (id: string, onto: string) => void;
  resize: (id: string, span: number) => void;
  hide: (id: string) => void;
  /** Brings a hidden block back, as the last one. */
  add: (id: string) => void;
}

/**
 * The layout of one page, arranged for the whole account. Outside the
 * "Layout customization" mode the page shows what is saved. In the mode every
 * change goes to a draft: "Save" sends the whole draft, "Cancel" drops it.
 */
export function createPageLayout(page: PageLayoutId): PageLayout {
  const definition = PAGE_LAYOUT_DEFINITIONS[page];
  const [loaded, setLoaded] = createSignal(false);
  const [persisted, setPersisted] = createSignal<SavedPageLayout | null>(null);
  const [draft, setDraft] = createSignal<SavedPageLayout | null>(null);
  const [editing, setEditing] = createSignal(false);
  const [saving, setSaving] = createSignal(false);

  const current = () => (editing() ? draft() : persisted());
  const resolved = createMemo(() => resolvePageLayout(definition, current()));
  const blocks = () => resolved().blocks;
  const sameAs = (a: SavedPageLayout | null, b: SavedPageLayout | null) =>
    JSON.stringify(normalizePageLayout(definition, a)) ===
    JSON.stringify(normalizePageLayout(definition, b));

  // The layout can change elsewhere (an agent, another tab). It is read again
  // when the page comes back to the front, unless a draft is open.
  const load = () =>
    getPageLayout(page).then(
      (next) => {
        if (editing()) return;
        setPersisted(next);
        setLoaded(true);
      },
      () => undefined,
    );
  void load();
  const onVisible = () => {
    if (document.visibilityState === 'visible' && !editing()) void load();
  };
  document.addEventListener('visibilitychange', onVisible);
  onCleanup(() => document.removeEventListener('visibilitychange', onVisible));

  const act = (action: PageLayoutAction) => {
    if (!editing()) return;
    const result = applyPageLayoutAction(definition, draft(), action);
    if (result.error === undefined && result.changed) setDraft(result.saved);
  };
  const indexOf = (id: string) => blocks().findIndex((block) => block.id === id);
  const definitionOf = (id: string) => definition.blocks.find((block) => block.id === id);

  return {
    blocks,
    hidden: () => resolved().hidden,
    editable: loaded,
    editing,
    dirty: () => editing() && !sameAs(draft(), persisted()),
    saving,
    label: (id) => pageBlockLabel(definition, id),
    span: (id) => blocks().find((block) => block.id === id)?.span ?? PAGE_LAYOUT_COLUMNS,
    minSpan: (id) => definitionOf(id)?.minSpan ?? 1,
    edit: () => {
      if (!loaded()) return;
      setDraft(persisted());
      setEditing(true);
    },
    cancel: () => {
      setEditing(false);
      setDraft(null);
    },
    save: async () => {
      if (!editing() || saving()) return;
      const next = normalizePageLayout(definition, draft());
      setSaving(true);
      try {
        await savePageLayout(page, next);
        setPersisted(next);
        setEditing(false);
        setDraft(null);
      } catch {
        // fetchMutate already reported it; the draft stays open.
      } finally {
        setSaving(false);
      }
    },
    reset: () => {
      if (editing()) setDraft(null);
    },
    // Among the visible blocks: a hidden one in between is skipped.
    step: (id, delta) => {
      const neighbour = blocks()[indexOf(id) + delta];
      if (!neighbour) return;
      act({
        action: 'move',
        block: id,
        ...(delta === -1 ? { before: neighbour.id } : { after: neighbour.id }),
      });
    },
    drop: (id, onto) => {
      const from = indexOf(id);
      const to = indexOf(onto);
      if (from === -1 || to === -1 || from === to) return;
      act({ action: 'move', block: id, ...(from < to ? { after: onto } : { before: onto }) });
    },
    resize: (id, span) => act({ action: 'resize', block: id, span }),
    hide: (id) => act({ action: 'hide', block: id }),
    add: (id) => {
      act({ action: 'show', block: id });
      act({ action: 'move', block: id, position: 'last' });
    },
  };
}
