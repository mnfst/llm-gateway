import { For, Show, type Component } from 'solid-js';
import { PLATFORM_FILTER_KEY, type TagFilters } from 'manifest-shared';
import MultiSelect from './MultiSelect.jsx';
import InfoTooltip from './InfoTooltip.jsx';
import type { ViewColumn } from '../services/api/list-views.js';
import type { ListView } from '../services/list-view.js';
import { columnFilterName, platformLabel } from '../services/list-view-model.js';
import { pickedValues, valueDisabled, withValues } from '../services/tag-filter-model.js';
import '../styles/list-view.css';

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
 * One table heading of an arranged list. It only shows the heading: columns are
 * hidden, renamed and moved by asking an agent or with the CLI, not here.
 */
export const ColumnHeader: Component<ColumnHeaderProps> = (props) => {
  const column = (): ViewColumn =>
    props.listView.view().find((entry) => entry.id === props.columnId) ?? { id: props.columnId };
  return (
    <th class={props.class} data-col={props.columnId}>
      {props.listView.label(column())}
      <Show when={props.tooltip}>{(text) => <InfoTooltip text={text()} />}</Show>
    </th>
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
