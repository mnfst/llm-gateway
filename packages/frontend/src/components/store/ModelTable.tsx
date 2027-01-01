import { For, onMount, type Component, type JSX } from 'solid-js';
import type { ModelOfferRow } from 'manifest-shared';
import { AddColumnHeader, ColumnHeader, type SortDirection } from '../ListViewControls.jsx';
import FeatureIcon, { FEATURE_ICONS } from './FeatureIcon.jsx';
import VirtualList from '../VirtualList.jsx';
import OfferAction from './OfferAction.jsx';
import PayTag from './PayTag.jsx';
import ProviderLogo from './ProviderLogo.jsx';
import type { ListView } from '../../services/list-view.js';
import { modelHref, modelLogoKey, modelView } from '../../services/model-product.js';
import {
  FEATURE_LABELS,
  formatContext,
  offerPrice,
  PAYMENT_LABELS,
  type StoreSort,
} from '../../services/store-view.js';

const ROW_HEIGHT = 48;

/** How wide each column is: the grid follows the order the account chose. */
const COLUMN_WIDTHS: Record<string, string> = {
  model: 'minmax(160px, 1.6fr)',
  provider: 'minmax(112px, 1.2fr)',
  connection: '120px',
  payment: '120px',
  price: 'minmax(112px, 1fr)',
  usage: '104px',
  keys: '76px',
  context: '52px',
  features: '112px',
  action: '48px',
};
/** The width of the "+" heading, which has no cell under it. */
const ADD_WIDTH = '32px';

/** The columns the list can sort on, and the order each one stands for. */
const SORTS: Partial<Record<string, StoreSort['by']>> = {
  model: 'name',
  price: 'price',
  usage: 'usage',
  context: 'context',
};

/** Cells on the right, numbers whose digits line up. */
const NUMBERS = new Set(['price', 'usage', 'keys', 'context']);

export interface ModelTableProps {
  rows: readonly ModelOfferRow[];
  listView: ListView;
  sort: StoreSort;
  onSort: (sort: StoreSort) => void;
  /** The view of the line open next to the list (`modelView`). */
  opened?: string;
  /** Opens the model of a line, from the provider of that line. */
  onOpen: (row: ModelOfferRow) => void;
  /** What the account used on a line over 30 days, in a few words. */
  usageOf: (row: ModelOfferRow) => string;
  /** The keys that use a line: how many, and their names. */
  keysOf: (row: ModelOfferRow) => KeysUsing;
  /** Connects the provider of a line that is not connected yet. */
  onGet: (row: ModelOfferRow) => void;
  /** Turns the model of a line on or off with its provider. Resolves when it is done. */
  onSwitch: (row: ModelOfferRow, on: boolean) => Promise<unknown>;
  /** When this changes, the list goes back to its top. */
  resetKey: string;
}

/** The keys whose routes or requests name the model of a line. */
export interface KeysUsing {
  /** "3 keys", or a dash when none does. */
  text: string;
  /** Their names, one per line. */
  names: string;
}

/** The gap between two columns and the padding on each side of a line, in pixels. */
const COLUMN_GAP = 8;
const ROW_PADDING = 16;

/**
 * The width under which the columns no longer fit: the list then scrolls
 * sideways, and the switch stays in view.
 */
export function minTableWidth(ids: readonly string[]): number {
  const widths = [...ids.map((id) => COLUMN_WIDTHS[id] ?? '100px'), ADD_WIDTH];
  const columns = widths.reduce((total, width) => total + Number(/(\d+)px/.exec(width)![1]), 0);
  return columns + COLUMN_GAP * ids.length + ROW_PADDING * 2;
}

export function gridColumns(ids: readonly string[]): string {
  return [...ids.map((id) => COLUMN_WIDTHS[id] ?? 'minmax(100px, 1fr)'), ADD_WIDTH].join(' ');
}

const ModelRow: Component<{
  row: ModelOfferRow;
  columns: readonly string[];
  opened: boolean;
  usage: string;
  keys: KeysUsing;
  onOpen: () => void;
  onGet: () => void;
  onSwitch: (on: boolean) => Promise<unknown>;
}> = (props) => {
  const item = () => props.row.item;
  const offer = () => props.row.offer;
  const price = () => {
    if (offer().auth_type === 'subscription') return 'Included';
    if (offer().auth_type === 'local') return 'Local';
    return offerPrice(offer());
  };

  const cells: Record<string, () => JSX.Element> = {
    model: () => (
      <span class="model-table__model">
        <ProviderLogo
          id={item().maker}
          name={item().maker_name}
          size={20}
          model={modelLogoKey(item())}
        />
        <a
          class="model-table__name"
          href={modelHref(item().id, offer())}
          title={`${item().maker_name} ${item().name}`}
        >
          {item().name}
        </a>
      </span>
    ),
    provider: () => (
      <span class="model-table__provider" title={`${offer().provider_name} · ${offer().model}`}>
        <ProviderLogo id={offer().provider} name={offer().provider_name} size={16} />
        <span class="model-table__text">{offer().provider_name}</span>
      </span>
    ),
    connection: () => (
      <span class="model-table__text">
        {offer()
          .connections.map((connection) => connection.label)
          .join(', ') || '—'}
      </span>
    ),
    payment: () => <PayTag type={offer().auth_type} label={PAYMENT_LABELS[offer().auth_type]} />,
    price: () => price(),
    usage: () => props.usage,
    keys: () => <span title={props.keys.names || undefined}>{props.keys.text}</span>,
    context: () => formatContext(offer().context_window ?? item().context_window),
    features: () => (
      <span class="model-table__features">
        <For each={item().features} fallback="—">
          {(feature) => (
            <FeatureIcon svg={FEATURE_ICONS[feature]} label={FEATURE_LABELS[feature]} />
          )}
        </For>
      </span>
    ),
    action: () => (
      // A click on the switch or on Get is not a click on the line.
      <span class="model-table__action" onClick={(event) => event.stopPropagation()}>
        <OfferAction row={props.row} onGet={props.onGet} onSwitch={props.onSwitch} />
      </span>
    ),
  };

  return (
    <div
      class="model-table__row model-table__row--item"
      classList={{ 'model-table__row--open': props.opened }}
      role="row"
      onClick={(event) => {
        // A click that asks for a new tab stays the link's.
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        props.onOpen();
      }}
    >
      <For each={props.columns}>
        {(id) => (
          <span
            role="cell"
            class="model-table__cell"
            classList={{
              'model-table__number': NUMBERS.has(id),
              'model-table__pinned': id === 'action',
            }}
          >
            {cells[id]?.()}
          </span>
        )}
      </For>
      <span aria-hidden="true" />
    </div>
  );
};

/** The table while the models load, at its final height. */
export const ModelTableSkeleton: Component<{ rows: number }> = (props) => (
  <div class="model-table" role="status" aria-label="Loading models">
    <div class="model-table__row model-table__row--head" />
    <div class="model-table__body">
      <For each={Array.from({ length: props.rows })}>
        {() => (
          <div class="model-table__row" aria-hidden="true">
            <span class="skeleton skeleton--text" />
            <span class="skeleton skeleton--text" />
          </div>
        )}
      </For>
    </div>
  </div>
);

function headingClass(id: string): string | undefined {
  if (id === 'action') return 'model-table__pinned';
  return NUMBERS.has(id) ? 'model-table__number' : undefined;
}

/** One line per model and provider. Only the lines on screen are rendered. */
const ModelTable: Component<ModelTableProps> = (props) => {
  const columns = () => props.listView.view().map((column) => column.id);
  let table!: HTMLDivElement;
  // The lines scroll sideways in their own scroller: the headings follow them.
  onMount(() => {
    const [head, body] = table.children as unknown as [HTMLElement, HTMLElement];
    body.addEventListener('scroll', () => (head.scrollLeft = body.scrollLeft));
  });
  return (
    <div
      ref={table}
      class="model-table"
      role="table"
      aria-label="Models"
      aria-rowcount={props.rows.length + 1}
      style={{
        '--model-table-columns': gridColumns(columns()),
        '--model-table-min': `${minTableWidth(columns())}px`,
      }}
    >
      <div class="model-table__row model-table__row--head" role="row">
        <For each={columns()}>
          {(id) => {
            const by = SORTS[id];
            const direction = (): SortDirection | undefined => {
              if (props.sort.by !== by) return undefined;
              return props.sort.desc ? 'descending' : 'ascending';
            };
            return (
              <ColumnHeader
                listView={props.listView}
                columnId={id}
                cell="span"
                class={headingClass(id)}
                sort={
                  by && {
                    direction: direction(),
                    run: (next) => props.onSort({ by, desc: next === 'descending' }),
                  }
                }
              />
            );
          }}
        </For>
        <AddColumnHeader listView={props.listView} cell="span" />
      </div>
      <VirtualList
        class="model-table__body"
        items={props.rows}
        itemHeight={() => ROW_HEIGHT}
        resetKey={props.resetKey}
      >
        {(row) => (
          <ModelRow
            row={row}
            columns={columns()}
            opened={props.opened === modelView(row.item.id, row.offer)}
            usage={props.usageOf(row)}
            keys={props.keysOf(row)}
            onOpen={() => props.onOpen(row)}
            onGet={() => props.onGet(row)}
            onSwitch={(on) => props.onSwitch(row, on)}
          />
        )}
      </VirtualList>
    </div>
  );
};

export default ModelTable;
