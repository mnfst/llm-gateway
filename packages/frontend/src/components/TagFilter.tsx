import { createSignal, For, Show, onCleanup, type Component } from 'solid-js';
import { MAX_LISTED_TAG_VALUES, type TagFilters } from 'manifest-shared';
import {
  filterNameLabel,
  filterNames,
  filterValueLabel,
  filterValues,
  pickedValues,
  toggleValue,
  totalPicked,
  triggerLabel,
  valueDisabled,
  valuesCapped,
  withValues,
  type TagFilterChoices,
} from '../services/tag-filter-model.js';
import '../styles/tag-filter.css';

export { tagFilterOptionsFrom, type TagFilterOption } from '../services/tag-filter-model.js';

interface TagFilterProps extends TagFilterChoices {
  /** The active filters: one value or a list of values per name. */
  tagFilters: TagFilters;
  /** Filters set elsewhere (the column filters): they count toward the names cap. */
  otherFilters?: TagFilters;
  onChange: (tagFilters: TagFilters) => void;
}

/** A value list that is long enough to deserve a search box. */
const SEARCH_THRESHOLD = 8;

/** The panel's width (tag-filter.css) and the margin it keeps from the viewport edges. */
const PANEL_WIDTH = 440;
const VIEWPORT_MARGIN = 16;

/**
 * The panel hangs from the trigger's right edge. A trigger near the left of a
 * narrow page would push it off-screen, so it shifts right by what is missing
 * (a negative `right`), never past the viewport's right margin.
 */
export function panelRightOffset(triggerRight: number, viewportWidth: number): number {
  const width = Math.min(PANEL_WIDTH, viewportWidth - 2 * VIEWPORT_MARGIN);
  return Math.min(0, triggerRight - width - VIEWPORT_MARGIN);
}

/** Moves the focus to the previous or next enabled option of a list, wrapping around. */
function moveFocus(list: HTMLElement, step: 1 | -1): void {
  const options = [...list.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)')];
  if (options.length === 0) return;
  const at = options.indexOf(document.activeElement as HTMLButtonElement);
  options[(at + step + options.length) % options.length]!.focus();
}

/**
 * The "Tags" filter: one trigger opening a two-column panel. The left column
 * lists Platform and the tag names (with how many values are picked), the
 * right one the values of the highlighted name. Values of one name combine with
 * OR, names with AND, which is what the API does with the URL filter. Arrow
 * keys move within a column, Right and Left between them, Escape closes and
 * gives the focus back to the trigger.
 */
const TagFilter: Component<TagFilterProps> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [activeName, setActiveName] = createSignal('');
  const [query, setQuery] = createSignal('');
  const [panelRight, setPanelRight] = createSignal(0);
  let ref: HTMLDivElement | undefined;
  let trigger: HTMLButtonElement | undefined;
  let namesList: HTMLDivElement | undefined;
  let valuesList: HTMLDivElement | undefined;

  const names = () => filterNames(props, props.tagFilters);
  // The API caps the names of the whole filter, whichever control set them.
  const disabled = (name: string, value: string) =>
    valueDisabled({ ...props.otherFilters, ...props.tagFilters }, name, value);
  const picked = (name: string) => pickedValues(props.tagFilters, name);
  const total = () => totalPicked(props.tagFilters);
  const currentName = () => {
    const active = activeName();
    if (active && names().includes(active)) return active;
    return names().find((name) => picked(name).length > 0) ?? names()[0] ?? '';
  };
  const currentLabel = () => filterNameLabel(currentName());
  const values = () => filterValues(props, props.tagFilters, currentName());
  const visibleValues = () => {
    // The query applies only while its search box shows: a list that shrank
    // under the threshold hides the box, and its stale query with it.
    const needle = values().length > SEARCH_THRESHOLD ? query().trim().toLowerCase() : '';
    if (!needle) return values();
    return values().filter((value) =>
      filterValueLabel(currentName(), value).toLowerCase().includes(needle),
    );
  };
  const selectName = (name: string) => {
    setActiveName(name);
    setQuery('');
  };
  const close = () => {
    setOpen(false);
    trigger?.focus();
  };

  const onListKeyDown = (e: KeyboardEvent, list: 'names' | 'values') => {
    const el = list === 'names' ? namesList : valuesList;
    if (!el) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveFocus(el, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'ArrowRight' && list === 'names' && valuesList) {
      e.preventDefault();
      moveFocus(valuesList, 1);
    } else if (e.key === 'ArrowLeft' && list === 'values') {
      e.preventDefault();
      namesList?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    }
  };

  // Same outside-click handling as MultiSelect (composedPath, so a re-rendered
  // option still counts as inside).
  const handleClickOutside = (e: MouseEvent) => {
    if (!ref) return;
    const path = e.composedPath();
    const inside = path.length > 0 ? path.includes(ref) : ref.contains(e.target as Node);
    if (!inside) setOpen(false);
  };
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open()) close();
  };
  document.addEventListener('click', handleClickOutside);
  document.addEventListener('keydown', handleKeyDown);
  onCleanup(() => {
    document.removeEventListener('click', handleClickOutside);
    document.removeEventListener('keydown', handleKeyDown);
  });

  const check = (on: boolean) => (
    <span
      class="tag-filter__check"
      classList={{ 'tag-filter__check--on': on }}
      aria-hidden="true"
    />
  );

  return (
    <Show when={names().length > 0}>
      <div class="custom-select tag-filter" ref={ref} data-testid="tag-filter">
        <button
          ref={trigger}
          class="custom-select__trigger"
          classList={{
            'custom-select__trigger--open': open(),
            'tag-filter__trigger--active': total() > 0,
          }}
          onClick={() => {
            if (!open() && ref) {
              setPanelRight(panelRightOffset(ref.getBoundingClientRect().right, window.innerWidth));
            }
            setOpen(!open());
          }}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open()}
          aria-label={`Filter by tags: ${triggerLabel(props.tagFilters)}`}
        >
          <span class="custom-select__value">{triggerLabel(props.tagFilters)}</span>
          <span class="custom-select__chevron" aria-hidden="true" />
        </button>
        <Show when={open()}>
          <div
            class="custom-select__dropdown tag-filter__panel"
            style={{ right: `${panelRight()}px` }}
            role="dialog"
            aria-label="Tags"
          >
            <div class="tag-filter__columns">
              <div
                ref={namesList}
                class="tag-filter__names"
                role="listbox"
                aria-label="Filter by"
                onKeyDown={(e) => onListKeyDown(e, 'names')}
              >
                <For each={names()}>
                  {(name) => (
                    <button
                      type="button"
                      role="option"
                      class="custom-select__option tag-filter__name"
                      classList={{ 'custom-select__option--selected': name === currentName() }}
                      aria-selected={name === currentName()}
                      onClick={() => selectName(name)}
                    >
                      <span class="tag-filter__name-text">{filterNameLabel(name)}</span>
                      <Show when={picked(name).length > 0}>
                        <span class="tag-filter__count">{picked(name).length}</span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
              <div class="tag-filter__values">
                <Show when={values().length > SEARCH_THRESHOLD}>
                  <input
                    class="tag-filter__search"
                    type="search"
                    placeholder={`Search ${currentLabel()}`}
                    aria-label={`Search ${currentLabel()} values`}
                    value={query()}
                    onInput={(e) => setQuery(e.currentTarget.value)}
                  />
                </Show>
                <div
                  ref={valuesList}
                  role="listbox"
                  aria-multiselectable="true"
                  aria-label={`${currentLabel()} values`}
                  onKeyDown={(e) => onListKeyDown(e, 'values')}
                >
                  <button
                    type="button"
                    role="option"
                    class="custom-select__option custom-select__option--top"
                    classList={{
                      'custom-select__option--selected': picked(currentName()).length === 0,
                    }}
                    aria-selected={picked(currentName()).length === 0}
                    onClick={() => props.onChange(withValues(props.tagFilters, currentName(), []))}
                  >
                    {check(picked(currentName()).length === 0)}
                    <span class="tag-filter__value-text">Any {currentLabel()}</span>
                  </button>
                  <For each={visibleValues()}>
                    {(value) => (
                      <button
                        type="button"
                        role="option"
                        class="custom-select__option custom-select__option--top"
                        classList={{
                          'custom-select__option--selected': picked(currentName()).includes(value),
                          'custom-select__option--disabled': disabled(currentName(), value),
                        }}
                        aria-selected={picked(currentName()).includes(value)}
                        disabled={disabled(currentName(), value)}
                        title={value}
                        onClick={() =>
                          props.onChange(toggleValue(props.tagFilters, currentName(), value))
                        }
                      >
                        {check(picked(currentName()).includes(value))}
                        <span class="tag-filter__value-text">
                          {filterValueLabel(currentName(), value)}
                        </span>
                      </button>
                    )}
                  </For>
                  <Show when={visibleValues().length === 0}>
                    <p class="tag-filter__empty">No value matches.</p>
                  </Show>
                </div>
                {/* The search only looks through the listed values. */}
                <Show when={valuesCapped(props, currentName())}>
                  <p class="tag-filter__capped">
                    Showing the {MAX_LISTED_TAG_VALUES} most recent values
                  </p>
                </Show>
              </div>
            </div>
            <div class="tag-filter__footer">
              <span class="tag-filter__hint">
                {total() === 0 ? 'No tag filter' : `${total()} selected`}
              </span>
              <button
                type="button"
                class="tag-filter__clear"
                disabled={total() === 0}
                onClick={() => props.onChange({})}
              >
                Clear all
              </button>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
};

export default TagFilter;
