import { createMemo, createSignal, For, onMount, Show, type Component } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import {
  CONNECTION_GROUP_LABELS,
  providerChoices,
  type Connection,
} from '../../services/connections.js';
import {
  loadProviderCatalog,
  providerCatalog,
  providerCatalogFailed,
} from '../../services/provider-catalog-store.js';
import ProviderLogo from './ProviderLogo.jsx';

export interface ProviderChoicesProps {
  connections: Connection[];
  showLocal: boolean;
  /** Listed first: how the person who opened this already said they pay. */
  first?: string;
  onPick: (authType: AuthType, providerId: string) => void;
  onCustom: () => void;
}

/** Every provider Manifest's model catalog offers to connect, by the way it is paid. */
const ProviderChoices: Component<ProviderChoicesProps> = (props) => {
  const [search, setSearch] = createSignal('');
  // App loads the catalog once; this covers a panel opened before it answered.
  onMount(() => void loadProviderCatalog());
  const groups = createMemo(() => {
    const text = search().trim().toLowerCase();
    return [...providerChoices(props.connections, props.showLocal)]
      .map(([authType, choices]) => ({
        authType,
        choices: choices.filter(({ provider }) => provider.name.toLowerCase().includes(text)),
      }))
      .filter((group) => group.choices.length > 0)
      .sort((a, b) => Number(b.authType === props.first) - Number(a.authType === props.first));
  });

  return (
    <div class="provider-choices">
      <input
        type="search"
        class="store-page__search"
        placeholder="Search a provider"
        aria-label="Search a provider"
        value={search()}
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
      <For
        each={providerCatalog() ? groups() : []}
        fallback={
          <Show when={providerCatalog()}>
            <p class="store-filters__none">No provider with this name.</p>
          </Show>
        }
      >
        {(group) => (
          <section aria-label={CONNECTION_GROUP_LABELS[group.authType]}>
            <h3 class="store-filters__title">{CONNECTION_GROUP_LABELS[group.authType]}</h3>
            <div class="provider-choices__list">
              <For each={group.choices}>
                {({ provider, connected }) => (
                  <button
                    type="button"
                    class="provider-choices__row"
                    onClick={() => props.onPick(group.authType, provider.id)}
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
          </section>
        )}
      </For>
      <div class="provider-choices__custom">
        <span>Another provider, with an address compatible with OpenAI or Anthropic</span>
        <button type="button" class="btn btn--outline btn--sm" onClick={props.onCustom}>
          Add a custom provider
        </button>
      </div>
    </div>
  );
};

export default ProviderChoices;
