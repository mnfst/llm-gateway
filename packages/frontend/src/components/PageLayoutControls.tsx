import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  type Component,
  type JSX,
} from 'solid-js';
import { PAGE_LAYOUT_COLUMNS } from 'manifest-shared';
import type { PageLayout } from '../services/page-layout.js';
import '../styles/action-menu.css';
import '../styles/page-layout.css';

/**
 * The gear of a page header: a quiet icon whose menu holds "Edit layout",
 * which puts the page in "Layout customization". Absent until the layout has
 * loaded, and while the mode is on.
 */
export const PageOptionsMenu: Component<{ layout: PageLayout }> = (props) => {
  const [open, setOpen] = createSignal(false);
  let root: HTMLDivElement | undefined;
  createEffect(() => {
    if (!open()) return;
    const onClick = (e: MouseEvent) => {
      if (!e.composedPath().includes(root!)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    onCleanup(() => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    });
  });
  return (
    <Show when={props.layout.editable() && !props.layout.editing()}>
      <div class="action-menu" classList={{ 'action-menu--open': open() }} ref={root}>
        <button
          type="button"
          class="action-menu__trigger"
          aria-label="Page options"
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <Show when={open()}>
          <div class="action-menu__dropdown">
            <button
              type="button"
              class="action-menu__item"
              onClick={() => {
                setOpen(false);
                props.layout.edit();
              }}
            >
              Edit layout
            </button>
          </div>
        </Show>
      </div>
    </Show>
  );
};

/**
 * The bar of the "Layout customization" mode: what the mode is, the hidden
 * blocks to bring back, and Reset, Cancel and Save. Save is off until the
 * draft differs from the saved layout.
 */
export const LayoutBar: Component<{ layout: PageLayout }> = (props) => (
  <Show when={props.layout.editing()}>
    <div class="layout-bar" role="region" aria-label="Layout customization">
      <div class="layout-bar__row">
        <div class="layout-bar__title">Layout customization</div>
        <div class="layout-bar__hint">
          Drag a block to move it, pull its right edge to resize it.
        </div>
        <div class="layout-bar__actions">
          <button type="button" class="layout-bar__btn" onClick={() => props.layout.reset()}>
            Reset layout
          </button>
          <button type="button" class="layout-bar__btn" onClick={() => props.layout.cancel()}>
            Cancel
          </button>
          <button
            type="button"
            class="layout-bar__btn layout-bar__btn--save"
            disabled={!props.layout.dirty() || props.layout.saving()}
            onClick={() => void props.layout.save()}
          >
            {props.layout.saving() ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
      <Show when={props.layout.hidden().length > 0}>
        <div class="layout-bar__row layout-bar__row--hidden">
          <span class="layout-bar__hint">Add a block:</span>
          <For each={props.layout.hidden()}>
            {(block) => (
              <button
                type="button"
                class="layout-bar__chip"
                aria-label={`Add ${props.layout.label(block.id)}`}
                onClick={() => props.layout.add(block.id)}
              >
                + {props.layout.label(block.id)}
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  </Show>
);

const icon = (path: string): JSX.Element => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);

interface PageGridProps {
  layout: PageLayout;
  /** What each block renders, by block id. */
  blocks: Record<string, () => JSX.Element>;
}

/**
 * The blocks of a page on its grid of 12 columns, in the order and at the
 * widths of its layout. In "Layout customization" each block gets a toolbar
 * (move, width, hide), can be dragged onto another block to take its place and
 * resized from its right edge, and its content does not react to the mouse.
 */
export const PageGrid: Component<PageGridProps> = (props) => {
  let grid: HTMLDivElement | undefined;
  const [dragged, setDragged] = createSignal<string | null>(null);
  const [target, setTarget] = createSignal<string | null>(null);
  // Ids, not blocks: a block that only changes width keeps its content mounted.
  const ids = createMemo(() => props.layout.blocks().map((block) => block.id), [], {
    equals: (a, b) => a.join() === b.join(),
  });
  const editing = () => props.layout.editing();

  /** The block under the pointer, if any. */
  const blockAt = (x: number, y: number): string | null =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-block]')?.dataset.block ?? null;

  /** Follows the pointer from a block's handle; the block takes the place of the one it is released on. */
  const startDrag = (id: string, e: PointerEvent) => {
    e.preventDefault();
    setDragged(id);
    const onMove = (move: PointerEvent) => setTarget(blockAt(move.clientX, move.clientY));
    const onUp = (up: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const onto = blockAt(up.clientX, up.clientY);
      if (onto !== null) props.layout.drop(id, onto);
      setDragged(null);
      setTarget(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /** The width, in columns, that puts the right edge of a block under the pointer. */
  const spanAt = (item: HTMLElement, clientX: number): number => {
    const { width } = grid!.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid!).columnGap) || 0;
    const column = (width - gap * (PAGE_LAYOUT_COLUMNS - 1)) / PAGE_LAYOUT_COLUMNS;
    const wanted = clientX - item.getBoundingClientRect().left;
    return Math.round((wanted + gap) / (column + gap));
  };

  const startResize = (id: string, e: PointerEvent) => {
    e.preventDefault();
    const item = (e.currentTarget as HTMLElement).parentElement!;
    const clamp = (span: number) =>
      Math.max(props.layout.minSpan(id), Math.min(PAGE_LAYOUT_COLUMNS, span));
    const onMove = (move: PointerEvent) =>
      props.layout.resize(id, clamp(spanAt(item, move.clientX)));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div class="page-grid" classList={{ 'page-grid--editing': editing() }} ref={grid}>
      <For each={ids()}>
        {(id) => {
          const span = () => props.layout.span(id);
          const index = () => ids().indexOf(id);
          const label = () => props.layout.label(id);
          return (
            <div
              class="page-grid__item"
              classList={{
                'page-grid__item--medium': span() <= 8 && span() > 5,
                'page-grid__item--narrow': span() <= 5,
                'page-grid__item--dragged': dragged() === id,
                'page-grid__item--target': target() === id && dragged() !== id,
              }}
              style={{ '--span': span() }}
              data-block={id}
            >
              <Show when={editing()}>
                <div class="page-grid__bar">
                  <span
                    class="page-grid__handle"
                    title="Drag to move"
                    onPointerDown={(e) => startDrag(id, e)}
                  >
                    {icon('M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01')}
                    {label()}
                  </span>
                  <span class="page-grid__tools">
                    <button
                      type="button"
                      class="page-grid__tool"
                      aria-label={`Move ${label()} earlier`}
                      disabled={index() === 0}
                      onClick={() => props.layout.step(id, -1)}
                    >
                      {icon('M15 18l-6-6 6-6')}
                    </button>
                    <button
                      type="button"
                      class="page-grid__tool"
                      aria-label={`Move ${label()} later`}
                      disabled={index() === ids().length - 1}
                      onClick={() => props.layout.step(id, 1)}
                    >
                      {icon('M9 18l6-6-6-6')}
                    </button>
                    <button
                      type="button"
                      class="page-grid__tool"
                      aria-label={`Make ${label()} narrower`}
                      disabled={span() <= props.layout.minSpan(id)}
                      onClick={() => props.layout.resize(id, span() - 1)}
                    >
                      {icon('M5 12h14')}
                    </button>
                    <span class="page-grid__span" title="Width in columns, out of 12">
                      {span()}/{PAGE_LAYOUT_COLUMNS}
                    </span>
                    <button
                      type="button"
                      class="page-grid__tool"
                      aria-label={`Make ${label()} wider`}
                      disabled={span() >= PAGE_LAYOUT_COLUMNS}
                      onClick={() => props.layout.resize(id, span() + 1)}
                    >
                      {icon('M12 5v14M5 12h14')}
                    </button>
                    <button
                      type="button"
                      class="page-grid__tool"
                      aria-label={`Hide ${label()}`}
                      onClick={() => props.layout.hide(id)}
                    >
                      {icon('M18 6L6 18M6 6l12 12')}
                    </button>
                  </span>
                </div>
              </Show>
              <div class="page-grid__content" inert={editing()}>
                {props.blocks[id]?.()}
              </div>
              <Show when={editing()}>
                <div
                  class="page-grid__resize"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${label()}`}
                  onPointerDown={(e) => startResize(id, e)}
                />
              </Show>
            </div>
          );
        }}
      </For>
    </div>
  );
};
