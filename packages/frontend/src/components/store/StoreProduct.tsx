import { createSignal, For, Show, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { StoreItemBase } from 'manifest-shared';
import { modelLogoKey } from '../../services/model-product.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import CopyButton from '../CopyButton.jsx';
import ProviderLogo from './ProviderLogo.jsx';

/** One line of the facts of an item. */
export interface StoreFact {
  label: string;
  value: string;
  hint?: string;
  /** A value people paste elsewhere gets a copy button. */
  copy?: boolean;
}

export interface StoreAction {
  label: string;
  run: () => void;
}

export interface StoreTab {
  id: string;
  label: string;
  count?: number;
}

/** What a kind adds to the page of one of its items. */
export interface StoreProductParts {
  /** What the item is, in one sentence. */
  description: () => string;
  /** Under the name, in place of the maker: what this page is about. */
  subtitle?: () => string | undefined;
  /** The provider the subtitle names: its logo goes before it, small. */
  provider?: () => { id: string; name: string } | undefined;
  facts: () => StoreFact[];
  /** The button at the top, or none when there is nothing left to do. */
  action: () => StoreAction | null;
  busy?: () => boolean;
  /** Tabs after About. A count shows next to the label. */
  tabs?: () => StoreTab[];
  /** What About shows after the facts. */
  About?: Component;
  Tab?: Component<{ id: string }>;
}

/** How the dashboard shows one kind of item. */
export interface StoreKindDefinition<T extends StoreItemBase> {
  kind: T['kind'];
  /** Reads the item through a getter: it changes when the store reloads. */
  parts: (
    item: () => T,
    context: {
      store: StoreData;
      panel: Panel;
      openTab: (id: string) => void;
      /** The offer the page is about, as its kind names it. */
      variant: () => string | undefined;
    },
  ) => StoreProductParts;
}

/**
 * The page of one item of the store, whatever its kind. It opens like the
 * page of an app in a store: a card with the logo, the name, what the item is
 * and the button its kind says (or none), then its facts side by side, then
 * what its kind adds. The same in the right panel and on a page of its own.
 */
function StoreProduct<T extends StoreItemBase>(props: {
  item: T;
  definition: StoreKindDefinition<T>;
  variant?: string;
  store: StoreData;
  panel: Panel;
}) {
  const [view, setView] = createSignal('about');
  const parts = props.definition.parts(() => props.item, {
    store: props.store,
    panel: props.panel,
    openTab: setView,
    variant: () => props.variant,
  });
  const tabs = () => parts.tabs?.() ?? [];
  const shownView = () => (tabs().some((tab) => tab.id === view()) ? view() : 'about');

  const Tab: Component<StoreTab> = (tab) => (
    <button
      type="button"
      role="tab"
      class="panel__tab"
      classList={{ 'panel__tab--active': shownView() === tab.id }}
      aria-selected={shownView() === tab.id}
      onClick={() => setView(tab.id)}
    >
      {tab.label}
      <Show when={tab.count !== undefined}>
        <span class="store-page__count">{tab.count}</span>
      </Show>
    </button>
  );

  return (
    <article class="model-product" aria-label={props.item.name}>
      <header class="model-product__hero">
        <span class="model-product__logo">
          <ProviderLogo
            id={props.item.maker}
            name={props.item.maker_name}
            size={48}
            model={modelLogoKey(props.item)}
          />
        </span>
        <div class="model-product__title">
          <strong>{props.item.name}</strong>
          <p class="model-product__what">{parts.description()}</p>
          <span class="model-product__by">
            <Show when={parts.provider?.()}>
              {(provider) => <ProviderLogo id={provider().id} name={provider().name} size={14} />}
            </Show>
            {parts.subtitle?.() ?? props.item.maker_name}
          </span>
          <Show when={parts.action()}>
            {(action) => (
              <button
                type="button"
                class="btn btn--sm model-product__cta"
                disabled={parts.busy?.() ?? false}
                onClick={() => action().run()}
              >
                {action().label}
              </button>
            )}
          </Show>
        </div>
      </header>

      <dl class="model-product__facts">
        <For each={parts.facts().filter((fact) => !fact.copy)}>
          {(fact) => (
            <div>
              <dt>{fact.label}</dt>
              <dd title={fact.hint}>{fact.value}</dd>
            </div>
          )}
        </For>
      </dl>
      <For each={parts.facts().filter((fact) => fact.copy)}>
        {(fact) => (
          <p class="model-product__copy">
            <span>{fact.label}</span>
            <code>{fact.value}</code>
            <CopyButton text={fact.value} label="Copy" />
          </p>
        )}
      </For>

      <Show when={tabs().length > 0}>
        <div class="panel__tabs" role="tablist" aria-label={props.item.name}>
          <Tab id="about" label="About" />
          <For each={tabs()}>{(tab) => <Tab {...tab} />}</For>
        </div>
      </Show>

      <Show
        when={shownView() === 'about'}
        fallback={<Dynamic component={parts.Tab} id={shownView()} />}
      >
        <Dynamic component={parts.About} />
      </Show>
    </article>
  );
}

export default StoreProduct;
