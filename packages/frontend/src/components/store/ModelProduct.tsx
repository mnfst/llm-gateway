import { createSignal, For, Show, type Component } from 'solid-js';
import { keyUsesModel, type ModelItem, type StoreOffer } from 'manifest-shared';
import { getModelKeys } from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import {
  chooseOffer,
  describeModel,
  offerState,
  sortOffers,
} from '../../services/model-product.js';
import { turnOffOffer, turnOnOffer } from '../../services/offer-switch.js';
import { createSafeResource } from '../../services/safe-resource.js';
import {
  FEATURE_LABELS,
  formatContext,
  offerPrice,
  OUTPUT_LABELS,
  PAYMENT_LABELS,
  priceSummary,
  usageSummary,
} from '../../services/store-view.js';
import OfferAction from './OfferAction.jsx';
import ProviderLogo from './ProviderLogo.jsx';
import type { StoreKindDefinition } from './StoreProduct.jsx';
import ModelUsage from './ModelUsage.jsx';
import UseModel from './UseModel.jsx';

const UNKNOWN = 'Not published';

/**
 * What a model adds to its page: its price, context and features, who serves
 * it, the account's last 30 days, how to call it and which keys use it.
 */
export const modelKind: StoreKindDefinition<ModelItem> = {
  kind: 'model',
  parts: (item, { store, panel, openTab }) => {
    const [busy, setBusy] = createSignal(false);
    /** The connection the Usage tab is narrowed to, '' for all of them. */
    const [usageConnection, setUsageConnection] = createSignal('');
    // Read again with the list: a change of routing or of models shows at once.
    const [keys, { refetch: refetchKeys }] = createSafeResource(
      () => item().active && item(),
      (current) => getModelKeys(current.id),
    );
    const using = () => keys.latest?.filter(keyUsesModel) ?? [];
    const offers = () => sortOffers(item().offers);
    const usage = () => store.usageOf(item().id);

    /** One provider can sell a model under several ids: the id then tells them apart. */
    const offerName = (offer: StoreOffer) =>
      offers().some(
        (other) =>
          other !== offer &&
          other.provider === offer.provider &&
          other.auth_type === offer.auth_type,
      )
        ? `${offer.provider_name} · ${offer.model}`
        : offer.provider_name;
    const connectionName = (id: string | null, fallback: string) => {
      const found = store.connections().find((connection) => connection.id === id);
      return found ? connectionTitle(found, store.connections()) : fallback;
    };

    const turnOn = async (offer: StoreOffer) => {
      setBusy(true);
      try {
        await turnOnOffer(item(), offer, panel);
        store.reload();
      } catch {
        // changeModelSelection already said why.
      } finally {
        setBusy(false);
      }
    };
    /** Deeper in the panel when the model shows in one, else a panel of its own. */
    const open = (kind: string, id: string) =>
      panel.view() ? panel.push(kind, id) : panel.show(kind, id);
    const getFrom = (offer: StoreOffer) =>
      offerState(offer) === 'ready'
        ? void turnOn(offer)
        : open('get', `${offer.auth_type}:${offer.provider}:${offer.model}`);
    const turnOff = async (offer: StoreOffer) => {
      if (await turnOffOffer(item(), offer, (view) => open('models', view))) {
        store.reload();
      }
    };
    const offerUsage = (offer: StoreOffer) =>
      usage().filter((row) => row.provider === offer.provider && row.auth_type === offer.auth_type);
    /** Connected, or not; a connection removed since still shows its usage. */
    const offerStatus = (offer: StoreOffer) => {
      if (offer.connections.length > 0) return 'Connected';
      return offerUsage(offer).length > 0 ? 'Disconnected' : 'Not connected';
    };
    const connectionNames = (offer: StoreOffer) =>
      offer.connections.map(({ id, label }) => connectionName(id, label)).join(', ');

    const About: Component = () => (
      <>
        <section aria-labelledby="model-offers">
          <h3 class="model-product__heading" id="model-offers">
            Get it from
          </h3>
          <div class="model-offers model-offers--table" role="table" aria-label="Get it from">
            <div class="model-offers__row model-offers__row--head" role="row">
              <span role="columnheader">Provider</span>
              <span role="columnheader">Paid by</span>
              <span role="columnheader" class="model-offers__number">
                Price / 1M
              </span>
              <span role="columnheader" class="model-offers__number">
                30 days
              </span>
              <span role="columnheader">Status</span>
              <span role="columnheader">
                <span class="sr-only">Active</span>
              </span>
            </div>
            <For each={offers()}>
              {(offer) => (
                <div class="model-offers__row" role="row">
                  <span class="model-offers__provider" role="cell">
                    <ProviderLogo id={offer.provider} name={offer.provider_name} size={20} />
                    <span class="model-offers__text" title={offer.model}>
                      {offerName(offer)}
                    </span>
                  </span>
                  <span class="model-offers__text model-offers__status" role="cell">
                    {PAYMENT_LABELS[offer.auth_type]}
                  </span>
                  <span class="model-offers__number" role="cell">
                    {offer.auth_type === 'api_key' ? offerPrice(offer) : 'Included'}
                  </span>
                  <span class="model-offers__number" role="cell">
                    {offerUsage(offer).length > 0 ? usageSummary(offerUsage(offer)) : '—'}
                  </span>
                  <span
                    class="model-offers__text model-offers__status"
                    role="cell"
                    title={connectionNames(offer) || undefined}
                  >
                    {offerStatus(offer)}
                  </span>
                  <span role="cell">
                    <OfferAction
                      row={{ item: item(), offer }}
                      onGet={() => getFrom(offer)}
                      onSwitch={(on) => (on ? turnOn(offer) : turnOff(offer))}
                    />
                  </span>
                </div>
              )}
            </For>
          </div>
          <p class="model-product__source">
            Prices are dollars per million input / output tokens. They come from models.dev and
            OpenRouter, or from the provider's own list once it is connected.
          </p>
        </section>

        <Show when={usage().length > 0}>
          <section aria-labelledby="model-usage">
            <h3 class="model-product__heading" id="model-usage">
              Your last 30 days
            </h3>
            <ul class="model-offers">
              <For each={usage()}>
                {(row) => (
                  <li>
                    <button
                      type="button"
                      class="model-offers__row model-offers__row--link"
                      title="See the usage of this model on this connection"
                      onClick={() => {
                        setUsageConnection(row.connection_id ?? '');
                        openTab('usage');
                      }}
                    >
                      <ProviderLogo id={row.provider} name={row.provider} size={24} />
                      <span class="model-offers__names">
                        <span>{connectionName(row.connection_id, 'A removed connection')}</span>
                        <span>{PAYMENT_LABELS[row.auth_type]}</span>
                      </span>
                      <span class="model-offers__price">
                        <span>{usageSummary([row])}</span>
                        <span>
                          {row.attempts.toLocaleString()} {row.attempts === 1 ? 'call' : 'calls'}
                        </span>
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>
      </>
    );

    const Tab: Component<{ id: string }> = (tab) => (
      <Show
        when={keys.latest}
        fallback={
          <Show when={keys.error} fallback={<span class="skeleton skeleton--text" />}>
            <p role="alert">
              Your keys could not be loaded.{' '}
              <button
                type="button"
                class="btn btn--outline btn--sm"
                onClick={() => void refetchKeys()}
              >
                Retry
              </button>
            </p>
          </Show>
        }
      >
        {(list) => (
          <Show
            when={tab.id === 'setup'}
            fallback={
              <ModelUsage
                item={item()}
                keys={list()}
                store={store}
                connection={usageConnection}
                onConnection={setUsageConnection}
                onReplace={() => open('replace', item().id)}
              />
            }
          >
            <UseModel item={item()} keys={list()} />
          </Show>
        )}
      </Show>
    );

    return {
      description: () => describeModel(item()),
      facts: () => {
        const price = priceSummary(item());
        return [
          { label: 'Price', value: price.text === '—' ? UNKNOWN : price.text, hint: price.hint },
          {
            label: 'Context',
            value: item().context_window
              ? `${formatContext(item().context_window!)} tokens`
              : UNKNOWN,
          },
          {
            label: 'Returns',
            value:
              item()
                .output_modalities?.map((modality) => OUTPUT_LABELS[modality])
                .join(', ') || UNKNOWN,
          },
          {
            label: 'Features',
            value:
              item()
                .features.map((feature) => FEATURE_LABELS[feature])
                .join(', ') || UNKNOWN,
          },
        ];
      },
      // Get until a connection serves it, Use until a key routes to it, then nothing.
      action: () => {
        if (!item().active) {
          const offer = chooseOffer(item());
          return offer ? { label: 'Get', run: () => getFrom(offer) } : null;
        }
        if (!keys.latest || using().length > 0) return null;
        return { label: 'Use', run: () => open('route', item().id) };
      },
      busy,
      tabs: () => {
        if (!item().active) return [];
        // A key uses it, or it served requests in the last 30 days.
        const shown = using().length > 0 || usage().length > 0;
        const tab = { id: 'usage', label: 'Usage' };
        return [
          ...(shown ? [using().length > 0 ? { ...tab, count: using().length } : tab] : []),
          { id: 'setup', label: 'Setup' },
        ];
      },
      About,
      Tab,
    };
  },
};
