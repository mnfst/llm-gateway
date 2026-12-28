import { createSignal, For, Match, Switch, type Component, type JSX } from 'solid-js';
import type { ModelOfferRow } from 'manifest-shared';
import { AddColumnHeader, ColumnHeader } from '../ListViewControls.jsx';
import VirtualList from '../VirtualList.jsx';
import ProviderLogo from './ProviderLogo.jsx';
import type { ListView } from '../../services/list-view.js';
import { modelHref, offerState } from '../../services/model-product.js';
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
  model: 'minmax(180px, 2fr)',
  provider: 'minmax(130px, 1.2fr)',
  payment: '96px',
  price: 'minmax(96px, 1fr)',
  context: '64px',
  features: 'minmax(110px, 1.2fr)',
  action: '64px',
};
/** The width of the "+" heading, which has no cell under it. */
const ADD_WIDTH = '32px';

/** The columns the list can sort on, and the order each one stands for. */
const SORTS: Partial<Record<string, StoreSort>> = {
  model: 'name',
  price: 'price',
  context: 'context',
};

/** Cells on the right, numbers whose digits line up. */
const NUMBERS = new Set(['price', 'context']);

export interface ModelTableProps {
  rows: readonly ModelOfferRow[];
  listView: ListView;
  sort: StoreSort;
  onSort: (sort: StoreSort) => void;
  /** The model open next to the list. */
  opened?: string;
  onOpen: (id: string) => void;
  /** Connects the provider of a line that is not connected yet. */
  onGet: (row: ModelOfferRow) => void;
  /** Turns the model of a line on or off with its provider. Resolves when it is done. */
  onSwitch: (row: ModelOfferRow, on: boolean) => Promise<unknown>;
  /** When this changes, the list goes back to its top. */
  resetKey: string;
}

export function gridColumns(ids: readonly string[]): string {
  return [...ids.map((id) => COLUMN_WIDTHS[id] ?? 'minmax(100px, 1fr)'), ADD_WIDTH].join(' ');
}

/** Get when nothing serves it yet, a switch once a connection can. */
const ActionCell: Component<{
  row: ModelOfferRow;
  onGet: () => void;
  onSwitch: (on: boolean) => Promise<unknown>;
}> = (props) => {
  const [busy, setBusy] = createSignal(false);
  const state = () => offerState(props.row.offer);
  const name = () => `${props.row.item.name} with ${props.row.offer.provider_name}`;
  const flip = async () => {
    setBusy(true);
    try {
      await props.onSwitch(state() !== 'active');
    } catch {
      // The request already said why.
    } finally {
      setBusy(false);
    }
  };
  return (
    <Switch>
      <Match when={state() === 'available'}>
        <button
          type="button"
          class="btn btn--outline btn--sm model-table__get"
          aria-label={`Get ${name()}`}
          onClick={props.onGet}
        >
          Get
        </button>
      </Match>
      <Match when={true}>
        <button
          type="button"
          role="switch"
          aria-checked={state() === 'active'}
          aria-label={`Use ${name()}`}
          class="settings-switch"
          classList={{ 'settings-switch--on': state() === 'active' }}
          disabled={busy()}
          onClick={() => void flip()}
        >
          <span class="settings-switch__track">
            <span class="settings-switch__thumb" />
          </span>
        </button>
      </Match>
    </Switch>
  );
};

const ModelRow: Component<{
  row: ModelOfferRow;
  columns: readonly string[];
  opened: boolean;
  onOpen: () => void;
  onGet: () => void;
  onSwitch: (on: boolean) => Promise<unknown>;
}> = (props) => {
  const item = () => props.row.item;
  const offer = () => props.row.offer;
  const features = () =>
    item()
      .features.map((feature) => FEATURE_LABELS[feature])
      .join(', ');
  const price = () => {
    if (offer().auth_type === 'subscription') return 'Included';
    if (offer().auth_type === 'local') return 'Local';
    return offerPrice(offer());
  };

  const cells: Record<string, () => JSX.Element> = {
    model: () => (
      <span class="model-table__model">
        <ProviderLogo id={item().maker} name={item().maker_name} size={20} />
        <a
          class="model-table__name"
          href={modelHref(item().id)}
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
    payment: () => <span class="model-table__text">{PAYMENT_LABELS[offer().auth_type]}</span>,
    price: () => price(),
    context: () => formatContext(offer().context_window ?? item().context_window),
    features: () => (
      <span class="model-table__text model-table__muted" title={features()}>
        {features() || '—'}
      </span>
    ),
    action: () => (
      // A click on the switch or on Get is not a click on the line.
      <span class="model-table__action" onClick={(event) => event.stopPropagation()}>
        <ActionCell row={props.row} onGet={props.onGet} onSwitch={props.onSwitch} />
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
            classList={{ 'model-table__number': NUMBERS.has(id) }}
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

/** One line per model and provider. Only the lines on screen are rendered. */
const ModelTable: Component<ModelTableProps> = (props) => {
  const columns = () => props.listView.view().map((column) => column.id);
  return (
    <div
      class="model-table"
      role="table"
      aria-label="Models"
      aria-rowcount={props.rows.length + 1}
      style={{ '--model-table-columns': gridColumns(columns()) }}
    >
      <div class="model-table__row model-table__row--head" role="row">
        <For each={columns()}>
          {(id) => {
            const sort = SORTS[id];
            return (
              <ColumnHeader
                listView={props.listView}
                columnId={id}
                cell="span"
                class={NUMBERS.has(id) ? 'model-table__number' : undefined}
                sort={sort ? { on: props.sort === sort, run: () => props.onSort(sort) } : undefined}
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
            opened={props.opened === row.item.id}
            onOpen={() => props.onOpen(row.item.id)}
            onGet={() => props.onGet(row)}
            onSwitch={(on) => props.onSwitch(row, on)}
          />
        )}
      </VirtualList>
    </div>
  );
};

export default ModelTable;
