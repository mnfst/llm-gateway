import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  type Component,
  type JSX,
} from 'solid-js';
import { Dynamic, Portal } from 'solid-js/web';
import { PLATFORM_FILTER_KEY, type TagFilters } from 'manifest-shared';
import MultiSelect from './MultiSelect.jsx';
import InfoTooltip from './InfoTooltip.jsx';
import type { ViewColumn } from '../services/api/list-views.js';
import type { ListView } from '../services/list-view.js';
import { columnFilterName, platformLabel } from '../services/list-view-model.js';
import { pickedValues, valueDisabled, withValues } from '../services/tag-filter-model.js';
import '../styles/list-view.css';

/**
 * A menu fixed to the viewport under its trigger, since the table's panel
 * clips. It hangs from the trigger's left edge, or from its right edge when the
 * trigger sits in the right half of the window, so it never leaves the screen.
 * It closes on an outside click, on Escape, and when a scroll moves its
 * trigger away from it.
 */
function createMenu() {
  const [open, setOpen] = createSignal(false);
  const [style, setStyle] = createSignal<JSX.CSSProperties>({});
  let trigger: HTMLButtonElement | undefined;
  let menu: HTMLDivElement | undefined;
  let anchor = { left: 0, top: 0 };
  const close = () => setOpen(false);
  const toggle = () => {
    if (!open()) {
      const rect = trigger!.getBoundingClientRect();
      anchor = { left: rect.left, top: rect.top };
      const top = `${rect.bottom + 4}px`;
      setStyle(
        rect.left > window.innerWidth / 2
          ? { top, left: 'auto', right: `${window.innerWidth - rect.right}px` }
          : { top, left: `${rect.left}px` },
      );
    }
    setOpen(!open());
  };
  createEffect(() => {
    if (!open()) return;
    const onClick = (e: MouseEvent) => {
      const path = e.composedPath();
      if (![trigger, menu].some((el) => el && path.includes(el))) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    // A scroll that leaves the trigger in place (the menu's own list, or one
    // that ended before the menu opened) keeps the menu.
    const onScroll = () => {
      const rect = trigger!.getBoundingClientRect();
      if (rect.left !== anchor.left || rect.top !== anchor.top) close();
    };
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    onCleanup(() => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    });
  });
  return {
    open,
    style,
    toggle,
    close,
    setTrigger: (el: HTMLButtonElement) => (trigger = el),
    setMenu: (el: HTMLDivElement) => (menu = el),
  };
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
  /** `span` for a table drawn as a grid of rows (role="columnheader"). */
  cell?: 'th' | 'span';
  /**
   * The list sorts on this column: the menu offers both ways, and the heading
   * says which one is on.
   */
  sort?: { direction?: SortDirection; run: (direction: SortDirection) => void };
}

/**
 * One table heading of an arranged list. Clicking it opens a menu to move the
 * column left or right, or to hide it; a locked column (the key of a key)
 * cannot be hidden. Until the list is editable (its saved view has loaded) the
 * heading is plain text. A heading is renamed by asking an agent or with the CLI.
 */
export type SortDirection = 'ascending' | 'descending';
const SORT_DIRECTIONS: readonly SortDirection[] = ['ascending', 'descending'];
const SORT_LABELS: Record<SortDirection, string> = {
  ascending: 'Sort ascending',
  descending: 'Sort descending',
};

export const ColumnHeader: Component<ColumnHeaderProps> = (props) => {
  const menu = createMenu();
  const id = () => props.columnId;
  const column = (): ViewColumn =>
    props.listView.view().find((entry) => entry.id === id()) ?? { id: id() };
  const label = () => props.listView.label(column());
  const index = () => props.listView.view().findIndex((entry) => entry.id === id());
  const act = (run: () => void) => {
    menu.close();
    run();
  };

  return (
    <Dynamic
      component={props.cell ?? 'th'}
      class={props.class}
      role={props.cell === 'span' ? 'columnheader' : undefined}
      aria-sort={props.sort?.direction}
      data-col={id()}
    >
      <Show when={props.listView.editable()} fallback={label()}>
        <button
          type="button"
          class="list-view-th__trigger"
          classList={{
            'list-view-th__trigger--open': menu.open(),
            'list-view-th__trigger--sorted': !!props.sort?.direction,
          }}
          ref={menu.setTrigger}
          aria-expanded={menu.open()}
          aria-label={`${label()} column options`}
          onClick={menu.toggle}
        >
          <span>{label()}</span>
          <span class="custom-select__chevron list-view-th__chevron" aria-hidden="true" />
        </button>
      </Show>
      <Show when={props.tooltip}>{(text) => <InfoTooltip text={text()} />}</Show>
      <Show when={menu.open()}>
        <Portal>
          <div class="action-menu__dropdown list-view-menu" style={menu.style()} ref={menu.setMenu}>
            <Show when={props.sort}>
              {(sort) => (
                <For each={SORT_DIRECTIONS}>
                  {(direction) => (
                    <button
                      type="button"
                      class="action-menu__item"
                      disabled={sort().direction === direction}
                      onClick={() => act(() => sort().run(direction))}
                    >
                      {SORT_LABELS[direction]}
                    </button>
                  )}
                </For>
              )}
            </Show>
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
              disabled={index() === props.listView.view().length - 1}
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
                Hide
              </button>
            </Show>
          </div>
        </Portal>
      </Show>
    </Dynamic>
  );
};

/**
 * The last heading of an arranged list: a "+" that lists the hidden columns
 * and brings the picked one back, as the last column. Empty until the list is
 * editable.
 */
export const AddColumnHeader: Component<{
  listView: ListView;
  class?: string;
  cell?: 'th' | 'span';
}> = (props) => {
  const menu = createMenu();
  const [query, setQuery] = createSignal('');
  const hidden = () => props.listView.hidden();
  const matches = () => {
    const wanted = query().trim().toLowerCase();
    return hidden().filter((column) => props.listView.label(column).toLowerCase().includes(wanted));
  };
  const toggle = () => {
    setQuery('');
    menu.toggle();
  };

  return (
    <Dynamic
      component={props.cell ?? 'th'}
      class={props.class}
      classList={{ 'list-view-add': true }}
      role={props.cell === 'span' ? 'columnheader' : undefined}
    >
      <Show when={props.listView.editable()}>
        <button
          type="button"
          class="list-view-th__trigger list-view-add__trigger"
          classList={{ 'list-view-th__trigger--open': menu.open() }}
          ref={menu.setTrigger}
          aria-expanded={menu.open()}
          aria-label="Add a column"
          onClick={toggle}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </Show>
      <Show when={menu.open()}>
        <Portal>
          <div
            class="action-menu__dropdown list-view-menu list-view-add__menu"
            style={menu.style()}
            ref={menu.setMenu}
          >
            <input
              type="search"
              class="list-view-add__search"
              placeholder="Search columns"
              aria-label="Search columns"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              ref={(el) => queueMicrotask(() => el.focus())}
            />
            <For
              each={matches()}
              fallback={
                <div class="list-view-add__empty">
                  {hidden().length === 0 ? 'No hidden column' : 'No column matches'}
                </div>
              }
            >
              {(column) => (
                <button
                  type="button"
                  class="action-menu__item"
                  onClick={() => {
                    menu.close();
                    props.listView.add(column.id);
                  }}
                >
                  {props.listView.label(column)}
                </button>
              )}
            </For>
          </div>
        </Portal>
      </Show>
    </Dynamic>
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
