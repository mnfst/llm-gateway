import { For, Show, type Component } from 'solid-js';
import type { ModelItem } from 'manifest-shared';
import VirtualList from '../VirtualList.jsx';
import ProviderLogo from './ProviderLogo.jsx';
import { modelHref } from '../../services/model-product.js';
import {
  FEATURE_LABELS,
  formatContext,
  priceSummary,
  providerOptions,
  usageSummary,
  type StoreSort,
  type UsageByModel,
} from '../../services/store-view.js';

const ROW_HEIGHT = 60;
/** Beyond this many, the row says how many more serve the model. */
const LOGOS_SHOWN = 4;

export interface ModelTableProps {
  items: readonly ModelItem[];
  usage: UsageByModel;
  usageLoading: boolean;
  sort: StoreSort;
  onSort: (sort: StoreSort) => void;
  /** The model open next to the list. */
  opened?: string;
  onOpen: (id: string) => void;
  /** When this changes, the list goes back to its top. */
  resetKey: string;
}

const SortButton: Component<{
  sort: StoreSort;
  label: string;
  current: StoreSort;
  onSort: (sort: StoreSort) => void;
}> = (props) => (
  <button
    type="button"
    class="model-table__sort"
    classList={{ 'model-table__sort--on': props.current === props.sort }}
    aria-pressed={props.current === props.sort}
    onClick={() => props.onSort(props.sort)}
  >
    {props.label}
  </button>
);

const ModelRow: Component<{
  item: ModelItem;
  usage: string;
  usageLoading: boolean;
  opened: boolean;
  onOpen: () => void;
}> = (props) => {
  const providers = () => providerOptions([props.item]);
  const price = () => priceSummary(props.item);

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
      <span class="model-table__model" role="cell">
        <ProviderLogo id={props.item.maker} name={props.item.maker_name} size={24} />
        <span class="model-table__names">
          <a class="model-table__name" href={modelHref(props.item.id)}>
            {props.item.name}
          </a>
          <span class="model-table__maker">{props.item.maker_name}</span>
        </span>
      </span>
      <span
        class="model-table__providers"
        role="cell"
        title={providers()
          .map((provider) => provider.label)
          .join(', ')}
      >
        <For each={providers().slice(0, LOGOS_SHOWN)}>
          {(provider) => <ProviderLogo id={provider.value} name={provider.label} size={18} named />}
        </For>
        <Show when={providers().length > LOGOS_SHOWN}>
          <span class="model-table__more">+{providers().length - LOGOS_SHOWN}</span>
        </Show>
      </span>
      <span
        class="model-table__features"
        role="cell"
        title={props.item.features.map((feature) => FEATURE_LABELS[feature]).join(', ')}
      >
        {props.item.features.map((feature) => FEATURE_LABELS[feature]).join(', ') || '—'}
      </span>
      <span class="model-table__number" role="cell" title={price().hint}>
        {price().text}
      </span>
      <span class="model-table__number" role="cell">
        {formatContext(props.item.context_window)}
      </span>
      <span class="model-table__number" role="cell">
        <Show when={!props.usageLoading} fallback={<span class="skeleton skeleton--text" />}>
          {props.usage}
        </Show>
      </span>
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

/** One line per model, whoever serves it. Only the lines on screen are rendered. */
const ModelTable: Component<ModelTableProps> = (props) => (
  <div class="model-table" role="table" aria-label="Models" aria-rowcount={props.items.length + 1}>
    <div class="model-table__row model-table__row--head" role="row">
      <span role="columnheader">
        <SortButton sort="name" label="Model" current={props.sort} onSort={props.onSort} />
      </span>
      <span role="columnheader">Served by</span>
      <span role="columnheader" class="model-table__features">
        Features
      </span>
      <span role="columnheader" class="model-table__number">
        <SortButton sort="price" label="Price / 1M" current={props.sort} onSort={props.onSort} />
      </span>
      <span role="columnheader" class="model-table__number">
        <SortButton sort="context" label="Context" current={props.sort} onSort={props.onSort} />
      </span>
      <span role="columnheader" class="model-table__number">
        <SortButton sort="usage" label="Usage (30d)" current={props.sort} onSort={props.onSort} />
      </span>
    </div>
    <VirtualList
      class="model-table__body"
      items={props.items}
      itemHeight={() => ROW_HEIGHT}
      resetKey={props.resetKey}
    >
      {(item) => (
        <ModelRow
          item={item}
          usage={usageSummary(props.usage.get(item.id))}
          usageLoading={props.usageLoading}
          opened={props.opened === item.id}
          onOpen={() => props.onOpen(item.id)}
        />
      )}
    </VirtualList>
  </div>
);

export default ModelTable;
