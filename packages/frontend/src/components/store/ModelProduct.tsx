import { createSignal, For, Show, type Component } from 'solid-js';
import { keyUsesModel, type ModelItem, type StoreOffer } from 'manifest-shared';
import { changeModelSelection, getModelKeys } from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import { announceModels } from '../../services/key-limits.js';
import {
  describeModel,
  offerState,
  sortOffers,
  type OfferState,
} from '../../services/model-product.js';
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
import ProviderLogo from './ProviderLogo.jsx';
import type { StoreKindDefinition } from './StoreProduct.jsx';
import UsedBy from './UsedBy.jsx';
import UseModel from './UseModel.jsx';

const UNKNOWN = 'Not published';

/**
 * What a model adds to its page: its price, context and features, who serves
 * it, the account's last 30 days, how to call it and which keys use it.
 */
export const modelKind: StoreKindDefinition<ModelItem> = {
  kind: 'model',
  parts: (item, { store, panel }) => {
    const [busy, setBusy] = createSignal(false);
    let offersList: HTMLElement | undefined;
    const [keys, { refetch: refetchKeys }] = createSafeResource(
      () => item().active && item().id,
      getModelKeys,
    );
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
        await changeModelSelection(
          offer.connections.map(({ id }) => ({ connection_id: id, activate: [offer.model] })),
        );
        void announceModels({
          message: `${item().name} is active`,
          itemId: item().id,
          share: { connectionId: offer.connections[0]!.id, models: [offer.model] },
          panel,
        });
        store.reload();
        void refetchKeys();
      } catch {
        // changeModelSelection already said why.
      } finally {
        setBusy(false);
      }
    };
    const getFrom = (offer: StoreOffer) =>
      offerState(offer) === 'ready'
        ? void turnOn(offer)
        : panel.push('get', `${offer.auth_type}:${offer.provider}:${offer.model}`);
    /** One way to get it: take it. Several: the choice is the user's. */
    const get = () => {
      const ready = offers().filter((offer) => offerState(offer) === 'ready');
      const choices = ready.length > 0 ? ready : offers();
      if (choices.length === 1) getFrom(choices[0]!);
      else {
        offersList?.scrollIntoView({ block: 'nearest' });
        offersList?.querySelector('button')?.focus();
      }
    };

    const OFFER_ACTIONS: Record<OfferState, (offer: StoreOffer) => string> = {
      active: (offer) =>
        offer.connections
          .filter((connection) => connection.active)
          .map(({ id, label }) => connectionName(id, label))
          .join(', '),
      ready: () => 'Connected, this model is off',
      available: () => 'Not connected',
    };

    const About: Component = () => (
      <>
        <section ref={offersList} aria-labelledby="model-offers">
          <h3 class="model-product__heading" id="model-offers">
            Get it from
          </h3>
          <ul class="model-offers">
            <For each={offers()}>
              {(offer) => (
                <li class="model-offers__row">
                  <ProviderLogo id={offer.provider} name={offer.provider_name} size={24} />
                  <span class="model-offers__names">
                    <span>{offerName(offer)}</span>
                    <span>{OFFER_ACTIONS[offerState(offer)](offer)}</span>
                  </span>
                  <span class="model-offers__price">
                    <span>{offer.auth_type === 'api_key' ? offerPrice(offer) : 'Included'}</span>
                    <span>{PAYMENT_LABELS[offer.auth_type]}</span>
                  </span>
                  <Show
                    when={offerState(offer) !== 'active'}
                    fallback={<span class="model-offers__on">Active</span>}
                  >
                    <button
                      type="button"
                      class="btn btn--outline btn--sm"
                      disabled={busy()}
                      aria-label={`Get ${item().name} from ${offerName(offer)}, ${PAYMENT_LABELS[offer.auth_type]}`}
                      onClick={() => getFrom(offer)}
                    >
                      Get
                    </button>
                  </Show>
                </li>
              )}
            </For>
          </ul>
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
                  <li class="model-offers__row">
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
            when={tab.id === 'use'}
            fallback={<UsedBy keys={list()} onReplace={() => panel.push('replace', item().id)} />}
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
      get,
      busy,
      tabs: () => [
        { id: 'use', label: 'Use' },
        {
          id: 'keys',
          label: keys.latest ? `Used by ${keys.latest.filter(keyUsesModel).length}` : 'Used by',
        },
      ],
      About,
      Tab,
    };
  },
};
