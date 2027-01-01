import { createSignal, For, Show, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { StoreItemBase } from 'manifest-shared';
import { modelLogoKey } from '../../services/model-product.js';
import type { Panel } from '../../services/panel.js';
import type { StoreData } from '../../services/store-data.js';
import FeatureIcon from './FeatureIcon.jsx';
import ProviderLogo from './ProviderLogo.jsx';

/** One line of the facts of an item. */
export interface StoreFact {
  label: string;
  value: string;
  hint?: string;
  /** Several values, each a tag with its icon, in place of the text. */
  tags?: { label: string; svg: string }[];
}

export interface StoreAction {
  label: string;
  run: () => void;
}

/** Whether the item is on, as a switch at the top. */
export interface StoreStatus {
  on: boolean;
  /** What the switch acts on, for screen readers. */
  name: string;
  flip: () => void;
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
  facts: () => StoreFact[];
  /** The button at the top, or none when there is nothing left to do. */
  action: () => StoreAction | null;
  /** The status of the item, on or off, next to the button. None when it cannot be switched. */
  status?: () => StoreStatus | null;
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
          <div class="model-product__name">
            <strong>{props.item.name}</strong>
            <Show when={parts.status?.()}>
              {(status) => (
                <button
                  type="button"
                  role="switch"
                  aria-checked={status().on}
                  aria-label={status().name}
                  class="model-product__status settings-switch"
                  classList={{ 'settings-switch--on': status().on }}
                  disabled={parts.busy?.() ?? false}
                  onClick={() => status().flip()}
                >
                  <span>Status</span>
                  <span class="settings-switch__track">
                    <span class="settings-switch__thumb" />
                  </span>
                </button>
              )}
            </Show>
          </div>
          <p class="model-product__what">{parts.description()}</p>
          {/* Where a switch can bring the button, its place is kept, so the page never jumps. */}
          <div
            class="model-product__cta-slot"
            classList={{ 'model-product__cta-slot--kept': !!parts.status?.() }}
          >
            <Show when={parts.action()}>
              {(action) => (
                <button
                  type="button"
                  class="btn btn--sm model-product__cta"
                  disabled={parts.busy?.() ?? false}
                  onClick={() => action().run()}
                >
                  {action().label}
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                </button>
              )}
            </Show>
          </div>
        </div>
      </header>

      <dl class="model-product__facts">
        <For each={parts.facts()}>
          {(fact) => (
            <div>
              <dt>{fact.label}</dt>
              <dd title={fact.hint}>
                <Show when={fact.tags?.length} fallback={fact.value}>
                  <span class="model-product__tags">
                    <For each={fact.tags}>
                      {(tag) => (
                        <span class="model-product__tag">
                          <FeatureIcon svg={tag.svg} />
                          {tag.label}
                        </span>
                      )}
                    </For>
                  </span>
                </Show>
              </dd>
            </div>
          )}
        </For>
      </dl>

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
