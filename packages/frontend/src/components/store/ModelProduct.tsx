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
import type { Panel } from '../../services/panel.js';
import { createSafeResource } from '../../services/safe-resource.js';
import type { StoreData } from '../../services/store-data.js';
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
import UsedBy from './UsedBy.jsx';
import UseModel from './UseModel.jsx';

type View = 'about' | 'use' | 'keys';

const UNKNOWN = 'Not published';

/**
 * Everything about one model, the same in the right panel and on its page:
 * what it is, what it costs, who serves it, how to call it and who uses it.
 */
const ModelProduct: Component<{ item: ModelItem; store: StoreData; panel: Panel }> = (props) => {
  const [view, setView] = createSignal<View>('about');
  const [busy, setBusy] = createSignal(false);
  let offersList!: HTMLElement;
  const [keys, { refetch: refetchKeys }] = createSafeResource(
    () => props.item.active && props.item.id,
    getModelKeys,
  );
  const shownView = (): View => (props.item.active ? view() : 'about');
  const offers = () => sortOffers(props.item.offers);
  const usage = () => props.store.usageOf(props.item.id);
  const price = () => priceSummary(props.item);

  /** One provider can sell a model under several ids: the id then tells them apart. */
  const offerName = (offer: StoreOffer) =>
    offers().some(
      (other) =>
        other !== offer && other.provider === offer.provider && other.auth_type === offer.auth_type,
    )
      ? `${offer.provider_name} · ${offer.model}`
      : offer.provider_name;
  const connectionName = (id: string | null, fallback: string) => {
    const found = props.store.connections().find((connection) => connection.id === id);
    return found ? connectionTitle(found, props.store.connections()) : fallback;
  };

  const turnOn = async (offer: StoreOffer) => {
    setBusy(true);
    try {
      await changeModelSelection(
        offer.connections.map(({ id }) => ({ connection_id: id, activate: [offer.model] })),
      );
      void announceModels({
        message: `${props.item.name} is active`,
        itemId: props.item.id,
        share: { connectionId: offer.connections[0]!.id, models: [offer.model] },
        panel: props.panel,
      });
      props.store.reload();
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
      : props.panel.push('get', `${offer.auth_type}:${offer.provider}:${offer.model}`);
  /** One way to get it: take it. Several: the choice is the user's. */
  const get = () => {
    const ready = offers().filter((offer) => offerState(offer) === 'ready');
    const choices = ready.length > 0 ? ready : offers();
    if (choices.length === 1) getFrom(choices[0]!);
    else {
      offersList.scrollIntoView({ block: 'nearest' });
      offersList.querySelector('button')?.focus();
    }
  };

  const Tab: Component<{ view: View; label: string }> = (tab) => (
    <button
      type="button"
      role="tab"
      class="panel__tab"
      classList={{ 'panel__tab--active': shownView() === tab.view }}
      aria-selected={shownView() === tab.view}
      onClick={() => setView(tab.view)}
    >
      {tab.label}
    </button>
  );

  const OFFER_ACTIONS: Record<OfferState, (offer: StoreOffer) => string> = {
    active: (offer) =>
      offer.connections
        .filter((connection) => connection.active)
        .map(({ id, label }) => connectionName(id, label))
        .join(', '),
    ready: () => 'Connected, this model is off',
    available: () => 'Not connected',
  };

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
            <button type="button" class="btn btn--primary btn--sm" disabled={busy()} onClick={get}>
              Get
            </button>
          }
        >
          <button type="button" class="btn btn--primary btn--sm" onClick={() => setView('use')}>
            Use
          </button>
        </Show>
      </header>

      <Show when={props.item.active}>
        <div class="panel__tabs" role="tablist" aria-label={props.item.name}>
          <Tab view="about" label="About" />
          <Tab view="use" label="Use" />
          <Tab
            view="keys"
            label={keys.latest ? `Used by ${keys.latest.filter(keyUsesModel).length}` : 'Used by'}
          />
        </div>
      </Show>

      <Show when={shownView() === 'about'}>
        <p class="model-product__what">{describeModel(props.item)}</p>
        <dl class="model-product__facts">
          <div>
            <dt>Price</dt>
            <dd title={price().hint}>{price().text === '—' ? UNKNOWN : price().text}</dd>
          </div>
          <div>
            <dt>Context</dt>
            <dd>
              {props.item.context_window
                ? `${formatContext(props.item.context_window)} tokens`
                : UNKNOWN}
            </dd>
          </div>
          <div>
            <dt>Returns</dt>
            <dd>
              {props.item.output_modalities
                ?.map((modality) => OUTPUT_LABELS[modality])
                .join(', ') || UNKNOWN}
            </dd>
          </div>
          <div>
            <dt>Features</dt>
            <dd>
              {props.item.features.map((feature) => FEATURE_LABELS[feature]).join(', ') || UNKNOWN}
            </dd>
          </div>
        </dl>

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
                      aria-label={`Get ${props.item.name} from ${offerName(offer)}, ${PAYMENT_LABELS[offer.auth_type]}`}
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
      </Show>

      <Show when={shownView() !== 'about'}>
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
              when={shownView() === 'use'}
              fallback={
                <UsedBy
                  keys={list()}
                  onReplace={() => props.panel.push('replace', props.item.id)}
                />
              }
            >
              <UseModel item={props.item} keys={list()} />
            </Show>
          )}
        </Show>
      </Show>
    </article>
  );
};

export default ModelProduct;
