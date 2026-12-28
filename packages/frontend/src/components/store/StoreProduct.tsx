import { createSignal, For, Show, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { StoreItemBase } from 'manifest-shared';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import ProviderLogo from './ProviderLogo.jsx';

/** One line of the facts of an item. */
export interface StoreFact {
  label: string;
  value: string;
  hint?: string;
}

/** What a kind adds to the page of one of its items. */
export interface StoreProductParts {
  /** What the item is, in one sentence. */
  description: () => string;
  facts: () => StoreFact[];
  /** What the Get button does while the item is not active. */
  get: () => void;
  busy?: () => boolean;
  /** Tabs after About once the item is active. The first one is what Use opens. */
  tabs?: () => { id: string; label: string }[];
  /** What About shows after the facts. */
  About?: Component;
  Tab?: Component<{ id: string }>;
}

/** How the dashboard shows one kind of item. */
export interface StoreKindDefinition<T extends StoreItemBase> {
  kind: T['kind'];
  /** Reads the item through a getter: it changes when the store reloads. */
  parts: (item: () => T, context: { store: StoreData; panel: Panel }) => StoreProductParts;
}

/**
 * The page of one item of the store, whatever its kind: its name and maker, a
 * Get button until the account uses it, then Use, what it is, its facts, and
 * what its kind adds. The same in the right panel and on a page of its own.
 */
function StoreProduct<T extends StoreItemBase>(props: {
  item: T;
  definition: StoreKindDefinition<T>;
  store: StoreData;
  panel: Panel;
}) {
  const parts = props.definition.parts(() => props.item, {
    store: props.store,
    panel: props.panel,
  });
  const [view, setView] = createSignal('about');
  const tabs = () => (props.item.active ? (parts.tabs?.() ?? []) : []);
  const shownView = () => (tabs().some((tab) => tab.id === view()) ? view() : 'about');
  const use = () => {
    const first = tabs()[0];
    if (first) setView(first.id);
  };

  const Tab: Component<{ id: string; label: string }> = (tab) => (
    <button
      type="button"
      role="tab"
      class="panel__tab"
      classList={{ 'panel__tab--active': shownView() === tab.id }}
      aria-selected={shownView() === tab.id}
      onClick={() => setView(tab.id)}
    >
      {tab.label}
    </button>
  );

  return (
    <article class="model-product" aria-label={props.item.name}>
      <header class="model-product__head">
        <ProviderLogo id={props.item.maker} name={props.item.maker_name} size={48} />
        <div class="model-product__title">
          <strong>{props.item.name}</strong>
          <span>{props.item.maker_name}</span>
        </div>
        <Show
          when={props.item.active}
          fallback={
            <button
              type="button"
              class="btn btn--primary btn--sm"
              disabled={parts.busy?.() ?? false}
              onClick={() => parts.get()}
            >
              Get
            </button>
          }
        >
          <button type="button" class="btn btn--primary btn--sm" onClick={use}>
            Use
          </button>
        </Show>
      </header>

      <Show when={tabs().length > 0}>
        <div class="panel__tabs" role="tablist" aria-label={props.item.name}>
          <Tab id="about" label="About" />
          <For each={tabs()}>{(tab) => <Tab id={tab.id} label={tab.label} />}</For>
        </div>
      </Show>

      <Show
        when={shownView() === 'about'}
        fallback={<Dynamic component={parts.Tab} id={shownView()} />}
      >
        <p class="model-product__what">{parts.description()}</p>
        <dl class="model-product__facts">
          <For each={parts.facts()}>
            {(fact) => (
              <div>
                <dt>{fact.label}</dt>
                <dd title={fact.hint}>{fact.value}</dd>
              </div>
            )}
          </For>
        </dl>
        <Dynamic component={parts.About} />
      </Show>
    </article>
  );
}

export default StoreProduct;
