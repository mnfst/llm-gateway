import { For, Show, type JSX } from 'solid-js';
import type { MessageRow, MessageColumnId } from './message-table-types.js';
import { tagNameOfColumn } from '../services/list-view-model.js';
import { columnHeader, renderCell } from './message-table-cells.jsx';

export interface MessageTableProps {
  items: MessageRow[];
  columns: MessageColumnId[];
  agentName?: string;
  customProviderName: (model: string) => string | undefined;
  agentPlatformLookup?: (
    name: string,
  ) => { platform: string | null; category: string | null } | undefined;
  onFallbackErrorClick?: (model: string) => void;
  onTriggerClick?: (id: string) => void;
  rowIdPrefix?: string;
  showHeaderTooltips?: boolean;
  expandable?: boolean;
  /** When set, clicking a row calls this (drawer mode). */
  onRowSelect?: (id: string) => void;
  /** The currently selected row ID (for focus highlight in drawer mode). */
  selectedRowId?: string | null;
  /** Renders the whole `<th>` of a column, for a list whose columns can be arranged. */
  headerCell?: (column: MessageColumnId) => JSX.Element;
  /** Renders the last `<th>`, above the row chevrons (the "+" of an arranged list). */
  trailingHeader?: (className: string) => JSX.Element;
}

/** The tag names that have their own column, so the Tags cell leaves them out. */
function tagColumnNames(columns: MessageColumnId[]): string[] {
  return columns.flatMap((column) => tagNameOfColumn(column) ?? []);
}

function ExpandableRow(props: {
  item: MessageRow;
  columns: MessageColumnId[];
  tableProps: MessageTableProps;
  rowId?: string;
}): JSX.Element {
  const ctx = {
    agentName: props.tableProps.agentName,
    customProviderName: props.tableProps.customProviderName,
    agentPlatformLookup: props.tableProps.agentPlatformLookup,
    onFallbackErrorClick: props.tableProps.onFallbackErrorClick,
    onTriggerClick: props.tableProps.onTriggerClick,
    get tagColumnNames() {
      return tagColumnNames(props.columns);
    },
  };

  const useDrawer = () => !!props.tableProps.onRowSelect;

  const handleRowClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, [role="button"]')) return;
    if (useDrawer()) {
      props.tableProps.onRowSelect!(props.item.id);
    }
  };

  return (
    <tr
      id={props.rowId}
      class={`msg-row--clickable${useDrawer() && props.tableProps.selectedRowId === props.item.id ? ' msg-row--selected' : ''}`}
      onClick={handleRowClick}
      tabindex={useDrawer() ? 0 : undefined}
      onKeyDown={(e) => {
        if (!useDrawer() || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          props.tableProps.onRowSelect!(props.item.id);
        }
      }}
    >
      <For each={props.columns}>{(col) => renderCell(col, props.item, ctx)}</For>
    </tr>
  );
}

function PlainRow(props: {
  item: MessageRow;
  columns: MessageColumnId[];
  tableProps: MessageTableProps;
  rowId?: string;
}): JSX.Element {
  const ctx = {
    agentName: props.tableProps.agentName,
    customProviderName: props.tableProps.customProviderName,
    agentPlatformLookup: props.tableProps.agentPlatformLookup,
    onFallbackErrorClick: props.tableProps.onFallbackErrorClick,
    onTriggerClick: props.tableProps.onTriggerClick,
    get tagColumnNames() {
      return tagColumnNames(props.columns);
    },
  };
  return (
    <tr id={props.rowId}>
      <For each={props.columns}>{(col) => renderCell(col, props.item, ctx)}</For>
    </tr>
  );
}

export default function MessageTable(props: MessageTableProps): JSX.Element {
  return (
    <table class="data-table">
      <thead>
        <tr>
          <For each={props.columns}>
            {(col) =>
              props.headerCell ? (
                props.headerCell(col)
              ) : (
                <th data-col={col}>{columnHeader(col, props.showHeaderTooltips)}</th>
              )
            }
          </For>
          <Show when={props.expandable}>
            <Show when={props.trailingHeader} fallback={<th class="msg-detail__chevron-th" />}>
              {(render) => render()('msg-detail__chevron-th')}
            </Show>
          </Show>
        </tr>
      </thead>
      <tbody>
        <For each={props.items}>
          {(item) =>
            props.expandable ? (
              <ExpandableRow
                item={item}
                columns={props.columns}
                tableProps={props}
                rowId={props.rowIdPrefix ? `${props.rowIdPrefix}${item.id}` : undefined}
              />
            ) : (
              <PlainRow
                item={item}
                columns={props.columns}
                tableProps={props}
                rowId={props.rowIdPrefix ? `${props.rowIdPrefix}${item.id}` : undefined}
              />
            )
          }
        </For>
      </tbody>
    </table>
  );
}
