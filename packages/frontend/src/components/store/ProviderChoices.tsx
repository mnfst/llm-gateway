import { createMemo, createSignal, For, onMount, Show, type Component } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import { providerChoices, type Connection } from '../../services/connections.js';
import {
  loadProviderCatalog,
  providerCatalog,
  providerCatalogFailed,
} from '../../services/provider-catalog-store.js';
import ProviderLogo from './ProviderLogo.jsx';

export interface ProviderChoicesProps {
  connections: Connection[];
  showLocal: boolean;
  /** The way to connect already chosen: its providers are listed. None yet: the ways are. */
  way?: AuthType;
  onWay: (authType: AuthType) => void;
  onPick: (authType: AuthType, providerId: string) => void;
  onCustom: () => void;
}

/** The ways to connect a provider, in the order the panel offers them. */
export const CONNECT_WAYS: readonly {
  id: AuthType | 'custom';
  name: string;
  text: string;
  title: string;
}[] = [
  {
    id: 'api_key',
    name: 'API key',
    text: 'Pay per use, with a key from the provider.',
    title: 'Connect with an API key',
  },
  {
    id: 'custom',
    name: 'Custom provider',
    text: 'Any address compatible with OpenAI or Anthropic.',
    title: 'Add a custom provider',
  },
  {
    id: 'local',
    name: 'Local',
    text: 'A model server on your machine.',
    title: 'Connect a local server',
  },
  {
    id: 'subscription',
    name: 'Subscription',
    text: 'A plan you already pay for.',
    title: 'Connect a subscription',
  },
];

/** First how to connect, then which provider: the ones Manifest's model catalog offers that way. */
const ProviderChoices: Component<ProviderChoicesProps> = (props) => {
  const [search, setSearch] = createSignal('');
  // App loads the catalog once; this covers a panel opened before it answered.
  onMount(() => void loadProviderCatalog());
  const ways = () => CONNECT_WAYS.filter((way) => way.id !== 'local' || props.showLocal);
  const choices = createMemo(() => {
    const text = search().trim().toLowerCase();
    const offered = providerChoices(props.connections, props.showLocal).get(props.way!) ?? [];
    return offered.filter(({ provider }) => provider.name.toLowerCase().includes(text));
  });

  return (
    <Show
      when={props.way}
      fallback={
        <ol class="connect-ways" aria-label="How to connect">
          <For each={ways()}>
            {(way) => (
              <li>
                <button
                  type="button"
                  class="connect-ways__way"
                  onClick={() => (way.id === 'custom' ? props.onCustom() : props.onWay(way.id))}
                >
                  <strong>{way.name}</strong>
                  <span>{way.text}</span>
                </button>
              </li>
            )}
          </For>
        </ol>
      }
    >
      <div class="provider-choices">
        <input
          type="search"
          class="store-page__search"
          placeholder="Search a provider"
          aria-label="Search a provider"
          value={search()}
          ref={(element) => queueMicrotask(() => element.focus())}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
        <Show when={providerCatalogFailed()}>
          <p role="alert">
            The providers could not be loaded.{' '}
            <button
              type="button"
              class="btn btn--outline btn--sm"
              onClick={() => void loadProviderCatalog(true)}
            >
              Retry
            </button>
          </p>
        </Show>
        <Show when={!providerCatalog() && !providerCatalogFailed()}>
          <p class="store-filters__none" role="status">
            Loading the providers…
          </p>
        </Show>
        <Show when={providerCatalog()}>
          <div class="provider-choices__list" role="group" aria-label="Providers">
            <For
              each={choices()}
              fallback={<p class="store-filters__none">No provider with this name.</p>}
            >
              {({ provider, connected }) => (
                <button
                  type="button"
                  class="provider-choices__row"
                  onClick={() => props.onPick(props.way!, provider.id)}
                >
                  <ProviderLogo id={provider.id} name={provider.name} size={20} />
                  <span class="provider-choices__name">{provider.name}</span>
                  <Show when={connected > 0}>
                    <span class="provider-choices__usage">{connected} connected</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
};

export default ProviderChoices;
