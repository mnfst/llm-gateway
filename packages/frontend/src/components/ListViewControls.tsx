import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  type Component,
  type JSX,
} from 'solid-js';
import { Portal } from 'solid-js/web';
import { PLATFORM_FILTER_KEY, type TagFilters } from 'manifest-shared';
import MultiSelect from './MultiSelect.jsx';
import InfoTooltip from './InfoTooltip.jsx';
import type { ViewColumn } from '../services/api/list-views.js';
import type { ListView } from '../services/list-view.js';
import { columnFilterName, platformLabel } from '../services/list-view-model.js';
import { pickedValues, valueDisabled, withValues } from '../services/tag-filter-model.js';
import '../styles/list-view.css';

/** The column being dragged, by id. One drag at a time, so module state is enough. */
let draggedColumn: string | null = null;

/**
 * Runs `close` on an outside click and on Escape while `open` holds. With
 * `onScroll`, a scroll closes too: a menu fixed to the viewport would
 * otherwise stay behind while its heading scrolls away.
 */
function closeOnOutside(
  open: () => boolean,
  inside: () => Array<Element | undefined>,
  close: () => void,
  onScroll = false,
) {
  createEffect(() => {
    if (!open()) return;
    const onClick = (e: MouseEvent) => {
      const path = e.composedPath();
      if (!inside().some((el) => el && path.includes(el))) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    if (onScroll) window.addEventListener('scroll', close, true);
    onCleanup(() => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    });
  });
}

interface ColumnHeaderProps {
  listView: ListView;
  /**
   * The column's id, not the column: a table keeps a heading while its column
   * is renamed, so the heading reads its label from the view each time.
   */
  columnId: string;
  /** Help text shown beside the heading (what "Input tokens" means). */
  tooltip?: string;
  /** Extra class for the `<th>` (column sizing of the host table). */
  class?: string;
}

/**
 * One table heading of a configurable list. Clicking it opens a menu to rename
 * the column, move it or hide it; dragging it onto another heading moves it
 * there. A locked column (the key of a key) can be renamed and moved, not hidden.
 * Until the list is editable (its saved view has loaded) the heading is plain text.
 */
export const ColumnHeader: Component<ColumnHeaderProps> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [renaming, setRenaming] = createSignal(false);
  const [dropTarget, setDropTarget] = createSignal(false);
  const [menuStyle, setMenuStyle] = createSignal<JSX.CSSProperties>({});
  let triggerRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  const id = () => props.columnId;
  const column = (): ViewColumn =>
    props.listView.view().find((entry) => entry.id === id()) ?? { id: id() };
  const label = () => props.listView.label(column());
  const editable = () => props.listView.editable();
  const index = () => props.listView.view().findIndex((column) => column.id === id());
  const isLast = () => index() === props.listView.view().length - 1;

  // The menu is fixed to the viewport, under the heading it belongs to.
  const toggle = () => {
    if (!open() && triggerRef) {
      const rect = triggerRef.getBoundingClientRect();
      setMenuStyle({ top: `${rect.bottom + 4}px`, left: `${rect.left}px` });
    }
    setOpen(!open());
  };
  closeOnOutside(
    open,
    () => [triggerRef, menuRef],
    () => setOpen(false),
    true,
  );

  const act = (run: () => void) => {
    setOpen(false);
    run();
  };
  const commitRename = (value: string) => {
    setRenaming(false);
    // Opening the rename and leaving it alone changes nothing, and saves nothing.
    if (value.trim() === label()) return;
    props.listView.rename(id(), value === props.listView.defaultLabel(id()) ? '' : value);
  };

  return (
    <th
      class={props.class}
      classList={{ 'list-view-th': editable(), 'list-view-th--drop': dropTarget() }}
      data-col={id()}
      draggable={editable() && !renaming()}
      onDragStart={(e) => {
        draggedColumn = id();
        e.dataTransfer?.setData('text/plain', id());
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => {
        draggedColumn = null;
        setDropTarget(false);
      }}
      onDragOver={(e) => {
        if (!editable() || !draggedColumn || draggedColumn === id()) return;
        e.preventDefault();
        setDropTarget(true);
      }}
      onDragLeave={() => setDropTarget(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropTarget(false);
        if (draggedColumn) props.listView.moveTo(draggedColumn, id());
        draggedColumn = null;
      }}
    >
      <Show when={editable()} fallback={label()}>
        <Show
          when={!renaming()}
          fallback={
            <input
              class="list-view-th__input"
              type="text"
              maxLength={40}
              value={label()}
              aria-label={`Name of the ${props.listView.defaultLabel(id())} column`}
              ref={(el) => queueMicrotask(() => el.select())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(e.currentTarget.value);
                if (e.key === 'Escape') setRenaming(false);
              }}
              onBlur={(e) => {
                if (renaming()) commitRename(e.currentTarget.value);
              }}
            />
          }
        >
          <button
            type="button"
            class="list-view-th__trigger"
            classList={{ 'list-view-th__trigger--open': open() }}
            ref={triggerRef}
            aria-expanded={open()}
            aria-label={`${label()} column options`}
            onClick={toggle}
          >
            <span>{label()}</span>
            <span class="custom-select__chevron list-view-th__chevron" aria-hidden="true" />
          </button>
        </Show>
      </Show>
      <Show when={props.tooltip}>{(text) => <InfoTooltip text={text()} />}</Show>
      <Show when={open()}>
        {/* In the body: the table's panel scrolls sideways and would clip the menu. */}
        <Portal>
          <div class="action-menu__dropdown list-view-menu" style={menuStyle()} ref={menuRef}>
            <button
              type="button"
              class="action-menu__item"
              onClick={() => act(() => setRenaming(true))}
            >
              Rename
            </button>
            <button
              type="button"
              class="action-menu__item"
              disabled={index() === 0}
              onClick={() => act(() => props.listView.move(id(), -1))}
            >
              Move left
            </button>
            <button
              type="button"
              class="action-menu__item"
              disabled={isLast()}
              onClick={() => act(() => props.listView.move(id(), 1))}
            >
              Move right
            </button>
            <Show when={!props.listView.isLocked(id())}>
              <button
                type="button"
                class="action-menu__item"
                onClick={() => act(() => props.listView.hide(id()))}
              >
                Hide column
              </button>
            </Show>
          </div>
        </Portal>
      </Show>
    </th>
  );
};

/** The "Columns" button: every column the list can show, each with a switch. */
export const ColumnsMenu: Component<{ listView: ListView }> = (props) => {
  const [open, setOpen] = createSignal(false);
  let rootRef: HTMLDivElement | undefined;
  closeOnOutside(
    open,
    () => [rootRef],
    () => setOpen(false),
  );

  return (
    <Show when={props.listView.editable()}>
      <div class="custom-select list-view-columns" ref={rootRef}>
        <button
          type="button"
          class="custom-select__trigger"
          classList={{ 'custom-select__trigger--open': open() }}
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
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
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16M15 4v16" />
          </svg>
          <span class="custom-select__value">Columns</span>
          <span class="custom-select__chevron" aria-hidden="true" />
        </button>
        <Show when={open()}>
          <div class="custom-select__dropdown custom-select__dropdown--wide list-view-columns__dropdown">
            <For each={props.listView.choices()}>
              {(choice) => (
                <button
                  type="button"
                  class="custom-select__option list-view-columns__option"
                  role="switch"
                  aria-checked={choice.visible}
                  disabled={choice.locked}
                  onClick={() =>
                    choice.visible ? props.listView.hide(choice.id) : props.listView.show(choice.id)
                  }
                >
                  <input
                    type="checkbox"
                    checked={choice.visible}
                    disabled={choice.locked}
                    tabIndex={-1}
                    aria-hidden="true"
                    style="pointer-events: none;"
                  />
                  <span class="list-view-columns__label">{choice.label}</span>
                  <Show when={choice.label !== props.listView.defaultLabel(choice.id)}>
                    <span class="custom-select__option-desc">
                      {props.listView.defaultLabel(choice.id)}
                    </span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={props.listView.customized()}>
              <button
                type="button"
                class="custom-select__option list-view-columns__reset"
                onClick={() => {
                  setOpen(false);
                  props.listView.reset();
                }}
              >
                Reset to default columns
              </button>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  );
};

interface ColumnFiltersProps {
  listView: ListView;
  /** The whole filter of the page, the names without a column included: the caps count them. */
  filters: TagFilters;
  onChange: (next: TagFilters) => void;
  /** The values a filter name offers (a tag name, or the platform filter key). */
  values: (name: string) => string[];
}

/** One select per visible tag or platform column, to filter the list by its values. */
export const ColumnFilters: Component<ColumnFiltersProps> = (props) => {
  const filterable = () =>
    props.listView.view().filter((column) => columnFilterName(column.id) !== null);
  return (
    <For each={filterable()}>
      {(column) => {
        const name = columnFilterName(column.id)!;
        const picked = () => pickedValues(props.filters, name);
        // A picked value the list no longer offers stays listed, so it can be unpicked.
        const options = () =>
          [...new Set([...props.values(name), ...picked()])].map((value) => ({
            value,
            label: name === PLATFORM_FILTER_KEY ? platformLabel(value) : value,
            // The caps of a filter: 20 values per name, 20 names in all.
            disabled: valueDisabled(props.filters, name, value),
          }));
        return (
          <MultiSelect
            options={options()}
            values={picked()}
            onChange={(next) => props.onChange(withValues(props.filters, name, next))}
            placeholder={`Any ${props.listView.label(column)}`}
            prefix={props.listView.label(column)}
            label={`Filter by ${props.listView.label(column)}`}
          />
        );
      }}
    </For>
  );
};
