import { createMemo, createSignal, For, Show, type Component } from 'solid-js';
import { AUTH_TYPES, MODEL_FEATURES, MODEL_OUTPUTS, type ModelItem } from 'manifest-shared';
import { formatNumber } from '../../services/formatters.js';
import {
  connectedFirst,
  CONTEXT_STEPS,
  FEATURE_LABELS,
  OUTPUT_LABELS,
  PAYMENT_LABELS,
  PRICE_STEPS,
  providerOptions,
  queryList,
  STORE_FILTER_PARAMS,
  type FilterOption,
  type StoreFilterParam,
  type StoreQuery,
} from '../../services/store-view.js';
import ProviderLogo from './ProviderLogo.jsx';
import FeatureIcon, { FEATURE_ICONS, OUTPUT_ICONS } from './FeatureIcon.jsx';

export interface StoreFiltersProps {
  items: readonly ModelItem[];
  query: StoreQuery;
  onChange: (param: StoreFilterParam, values: string[]) => void;
  /** Local servers only exist on a self-hosted install. */
  showLocal: boolean;
  /** The providers the account is connected to: first in the list, and marked. */
  connected: ReadonlySet<string>;
  /**
   * On the list of the account's own models: how many connections each provider
   * has. They are all connected, so only a provider with several says so.
   */
  connectionCounts?: ReadonlyMap<string, number>;
}

const PRICE_OPTIONS: FilterOption[] = PRICE_STEPS.map((step) => ({
  value: String(step),
  label: step === 0 ? 'Free' : `Up to $${step < 1 ? step.toFixed(2) : step} / 1M`,
}));

const CONTEXT_OPTIONS: FilterOption[] = CONTEXT_STEPS.map((step) => ({
  value: String(step),
  label: `${formatNumber(step)} or more`,
}));

const FEATURE_OPTIONS: FilterOption[] = MODEL_FEATURES.map((feature) => ({
  value: feature,
  label: FEATURE_LABELS[feature],
  icon: FEATURE_ICONS[feature],
}));

const OUTPUT_OPTIONS: FilterOption[] = MODEL_OUTPUTS.map((output) => ({
  value: output,
  label: OUTPUT_LABELS[output],
  icon: OUTPUT_ICONS[output],
}));

const FilterGroup: Component<{
  title: string;
  options: FilterOption[];
  values: string[];
  onChange: (values: string[]) => void;
  /** One value at a time: a price or a size, where two would contradict each other. */
  single?: boolean;
  /** A long list gets a field to find an option in it. */
  searchable?: boolean;
  /** Each option is a provider: its logo stands before its name. */
  logos?: boolean;
}> = (props) => {
  const [search, setSearch] = createSignal('');
  const shown = createMemo(() => {
    const text = search().trim().toLowerCase();
    return props.options.filter((option) => option.label.toLowerCase().includes(text));
  });
  const toggle = (value: string) => {
    if (props.values.includes(value)) {
      props.onChange(props.values.filter((picked) => picked !== value));
    } else {
      props.onChange(props.single ? [value] : [...props.values, value]);
    }
  };

  return (
    <fieldset class="store-filters__group">
      <legend class="store-filters__title">{props.title}</legend>
      <Show when={props.searchable}>
        <input
          type="search"
          class="store-filters__search"
          placeholder="Search"
          aria-label={`Search in ${props.title}`}
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
      </Show>
      <div
        class="store-filters__options"
        classList={{ 'store-filters__options--long': props.searchable }}
      >
        <For
          each={shown()}
          fallback={<span class="store-filters__none">Nothing with this name</span>}
        >
          {(option) => (
            <label class="store-filters__option">
              <input
                type="checkbox"
                checked={props.values.includes(option.value)}
                onChange={() => toggle(option.value)}
              />
              <Show when={props.logos}>
                <ProviderLogo id={option.value} name={option.label} size={16} />
              </Show>
              <Show when={option.icon}>{(svg) => <FeatureIcon svg={svg()} />}</Show>
              <span>{option.label}</span>
              <Show when={option.note}>
                <span class="store-filters__note">{option.note}</span>
              </Show>
            </label>
          )}
        </For>
      </div>
    </fieldset>
  );
};

/** The filters beside the list of models. They all add up, and live in the page address. */
const StoreFilters: Component<StoreFiltersProps> = (props) => {
  const providers = createMemo(() => {
    const counts = props.connectionCounts;
    return connectedFirst(
      providerOptions(props.items),
      props.connected,
      counts
        ? (provider) => {
            const count = counts.get(provider) ?? 0;
            return count > 1 ? `${count} connections` : undefined;
          }
        : undefined,
    );
  });
  const payments = (): FilterOption[] =>
    AUTH_TYPES.filter((type) => type !== 'local' || props.showLocal).map((type) => ({
      value: type,
      label: PAYMENT_LABELS[type],
    }));
  const group = (param: StoreFilterParam) => ({
    values: queryList(props.query[param]),
    onChange: (values: string[]) => props.onChange(param, values),
  });

  return (
    <div class="store-filters">
      <FilterGroup
        title={props.connectionCounts ? 'My providers' : 'Providers'}
        options={providers()}
        searchable
        logos
        {...group('provider')}
      />
      <FilterGroup title="Paid by" options={payments()} {...group('type')} />
      <FilterGroup title="Returns" options={OUTPUT_OPTIONS} {...group('output')} />
      <FilterGroup title="Price" options={PRICE_OPTIONS} single {...group('price')} />
      <FilterGroup title="Features" options={FEATURE_OPTIONS} {...group('feature')} />
      <FilterGroup title="Context" options={CONTEXT_OPTIONS} single {...group('context')} />
    </div>
  );
};

/** What each filter is called on a chip. */
const CHIP_TITLES: Record<StoreFilterParam, string> = {
  provider: 'Provider',
  connection: 'Connection',
  type: 'Paid by',
  output: 'Returns',
  price: 'Price',
  feature: 'Feature',
  context: 'Context',
};

const CHIP_LABELS: Partial<Record<StoreFilterParam, FilterOption[]>> = {
  output: OUTPUT_OPTIONS,
  price: PRICE_OPTIONS,
  feature: FEATURE_OPTIONS,
  context: CONTEXT_OPTIONS,
};

export interface ActiveFiltersProps {
  items: readonly ModelItem[];
  query: StoreQuery;
  onChange: (param: StoreFilterParam, values: string[]) => void;
  /** The name of a connection named in the address. */
  connectionName: (id: string) => string | undefined;
  /** Opens the model catalog with the same filters. */
  onCatalog: () => void;
  /** How many more lines the same filters find in the model catalog. */
  moreInCatalog: number;
}

/**
 * Everything that narrows the list, above it: one chip per value, each with a
 * cross. A filter ticked further down the column is then never the hidden
 * reason for a short list.
 */
export const ActiveFilters: Component<ActiveFiltersProps> = (props) => {
  const providers = createMemo(() => providerOptions(props.items));
  const label = (param: StoreFilterParam, value: string): string => {
    if (param === 'connection') return props.connectionName(value) ?? value;
    if (param === 'type') return PAYMENT_LABELS[value as keyof typeof PAYMENT_LABELS] ?? value;
    const options = param === 'provider' ? providers() : CHIP_LABELS[param]!;
    return options.find((option) => option.value === value)?.label ?? value;
  };
  const chips = createMemo(() =>
    STORE_FILTER_PARAMS.flatMap((param) =>
      queryList(props.query[param]).map((value) => ({ param, value })),
    ),
  );
  const remove = (param: StoreFilterParam, value: string) =>
    props.onChange(
      param,
      queryList(props.query[param]).filter((picked) => picked !== value),
    );

  return (
    <Show when={chips().length > 0}>
      <div class="store-chips" role="group" aria-label="Active filters">
        <For each={chips()}>
          {(chip) => (
            <span class="store-chips__chip">
              <span class="store-chips__title">{CHIP_TITLES[chip.param]}</span>
              <span>{label(chip.param, chip.value)}</span>
              <button
                type="button"
                class="store-chips__remove"
                aria-label={`Remove the filter ${CHIP_TITLES[chip.param]}: ${label(chip.param, chip.value)}`}
                onClick={() => remove(chip.param, chip.value)}
              >
                ×
              </button>
            </span>
          )}
        </For>
        <Show when={props.moreInCatalog > 0}>
          <button type="button" class="store-chips__more" onClick={() => props.onCatalog()}>
            {props.moreInCatalog} more in the model catalog
          </button>
        </Show>
      </div>
    </Show>
  );
};

export default StoreFilters;
