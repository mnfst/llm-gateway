import { useNavigate } from '@solidjs/router';
import { createSignal, For, Show, type Component } from 'solid-js';
import {
  isOfferActive,
  keyUsesModel,
  type ModelItem,
  type ModelKey,
  type StoreOffer,
} from 'manifest-shared';
import { getModelKeys } from '../../services/api/store.js';
import { connectionTitle } from '../../services/connections.js';
import {
  chooseOffer,
  describeModel,
  findOffer,
  modelHref,
  modelView,
  offerState,
  servedBy,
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
import CopyButton from '../CopyButton.jsx';
import NameTag from '../NameTag.jsx';
import { FEATURE_ICONS, OUTPUT_ICONS } from './FeatureIcon.jsx';
import OfferAction from './OfferAction.jsx';
import PayTag from './PayTag.jsx';
import ProviderLogo from './ProviderLogo.jsx';
import type { StoreKindDefinition } from './StoreProduct.jsx';
import ModelUsage from './ModelUsage.jsx';

const UNKNOWN = 'Not published';

/**
 * What a model adds to its page: its price, context and features, who serves
 * it, the account's last 30 days and which keys use it. Opened from a line of
 * the list, the page is about the model from that line's provider, and the
 * other providers come last.
 */
export const modelKind: StoreKindDefinition<ModelItem> = {
  kind: 'model',
  parts: (item, { store, panel, openTab, variant }) => {
    const navigate = useNavigate();
    const [busy, setBusy] = createSignal(false);
    /** The offer the page is about, or none: the model whoever serves it. */
    const focus = () => findOffer(item(), variant());
    /** The connection the Usage tab is narrowed to, '' for all of them. */
    const [usageConnection, setUsageConnection] = createSignal('');
    // Read again with the list: a change of routing or of models shows at once.
    const [keys, { refetch: refetchKeys }] = createSafeResource(
      () => item().active && item(),
      (current) => getModelKeys(current.id),
    );
    /** On the page of one offer, a key's routes are the ones that go through it. */
    const scoped = (key: ModelKey): ModelKey => {
      const offer = focus();
      if (!offer) return key;
      return {
        ...key,
        routes: key.routes.filter((use) => servedBy(offer, use.route.provider, use.route.authType)),
      };
    };
    const keyList = () => keys.latest?.map(scoped);
    const using = () => keyList()?.filter(keyUsesModel) ?? [];
    const offers = () => sortOffers(item().offers);
    const others = () => offers().filter((offer) => offer !== focus());
    const offerUsage = (offer: StoreOffer) =>
      store.usageOf(item().id).filter((row) => servedBy(offer, row.provider, row.auth_type));
    const usage = () => (focus() ? offerUsage(focus()!) : store.usageOf(item().id));
    const openOffer = (offer: StoreOffer) =>
      panel.view()
        ? panel.push('model', modelView(item().id, offer))
        : navigate(modelHref(item().id, offer));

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
    /** Connected, or not; a connection removed since still shows its usage. */
    const offerStatus = (offer: StoreOffer) => {
      if (offer.connections.length > 0) return 'Connected';
      return offerUsage(offer).length > 0 ? 'Disconnected' : 'Not connected';
    };

    /** Where the offer stands with the account's providers: its connections by name, or that it has none. */
    const connectionCell = (offer: StoreOffer) =>
      offer.connections.map((connection) => connection.label).join(', ') || offerStatus(offer);

    /** Every provider that has the model: how it is paid, its price, the connections that serve it, and its status. */
    const OffersTable: Component<{ label: string }> = (table) => (
      <div class="model-offers model-offers--table" role="table" aria-label={table.label}>
        <div class="model-offers__row model-offers__row--head" role="row">
          <span role="columnheader">Provider</span>
          <span role="columnheader">Paid by</span>
          <span role="columnheader" class="model-offers__number">
            Price / 1M
          </span>
          <span role="columnheader" class="model-offers__number">
            30 days
          </span>
          <span role="columnheader">Connection name</span>
          <span role="columnheader">Model status</span>
        </div>
        <For each={offers()}>
          {(offer) => (
            <div
              class="model-offers__row"
              classList={{ 'model-offers__row--current': offer === focus() }}
              role="row"
            >
              <span class="model-offers__provider" role="cell">
                <ProviderLogo id={offer.provider} name={offer.provider_name} size={20} />
                <Show
                  when={focus() && offer !== focus()}
                  fallback={
                    <span class="model-offers__text" title={offer.model}>
                      {offerName(offer)}
                    </span>
                  }
                >
                  <button
                    type="button"
                    class="model-offers__text model-offers__open"
                    aria-label={`${item().name} from ${offerName(offer)}, ${PAYMENT_LABELS[offer.auth_type]}`}
                    onClick={() => openOffer(offer)}
                  >
                    {offerName(offer)}
                  </button>
                </Show>
              </span>
              <span class="model-offers__text model-offers__status" role="cell">
                <PayTag type={offer.auth_type} label={PAYMENT_LABELS[offer.auth_type]} />
              </span>
              <span class="model-offers__number" role="cell">
                {offer.auth_type === 'api_key' ? offerPrice(offer) : 'Included'}
              </span>
              <span class="model-offers__number" role="cell">
                {offerUsage(offer).length > 0 ? usageSummary(offerUsage(offer)) : '—'}
              </span>
              <span class="model-offers__text model-offers__status" role="cell">
                {connectionCell(offer)}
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
    );

    const PriceSource: Component = () => (
      <p class="model-product__source">
        Prices are dollars per million input / output tokens. They come from models.dev and
        OpenRouter, or from the provider's own list once it is connected.
      </p>
    );

    const About: Component = () => (
      <>
        <Show
          when={focus()}
          fallback={
            <section aria-labelledby="model-offers">
              <h3 class="model-product__heading" id="model-offers">
                Get it from
              </h3>
              <OffersTable label="Get it from" />
              <PriceSource />
            </section>
          }
        >
          {(offer) => (
            <>
              {/* What an agent that asks for this model by name writes in `model`. */}
              <Show when={offer().request_model}>
                {(name) => (
                  <section class="model-offers" aria-label="Name to send">
                    <div class="model-offers__row model-offers__fact">
                      <span>Name to send</span>
                      <code>{name()}</code>
                      <CopyButton text={name()} label="Copy" />
                    </div>
                  </section>
                )}
              </Show>

              {/* What is about the provider: who it is, how it is paid, and the connections of the account. */}
              <section aria-labelledby="model-provider">
                <h3 class="model-product__heading" id="model-provider">
                  Provider
                </h3>
                <div class="model-offers">
                  <div class="model-offers__row model-offers__provider-card">
                    <ProviderLogo id={offer().provider} name={offer().provider_name} size={24} />
                    <span class="model-offers__text">{offerName(offer())}</span>
                    <For each={offer().connections}>
                      {(connection) => <NameTag name="Connection name" value={connection.label} />}
                    </For>
                    {/* A connection name says it is connected: only the other cases are said. */}
                    <Show when={offer().connections.length === 0}>
                      <span class="model-offers__text model-offers__status">
                        {offerStatus(offer())}
                      </span>
                    </Show>
                    <PayTag type={offer().auth_type} label={PAYMENT_LABELS[offer().auth_type]} />
                  </div>
                </div>
              </section>

              <section class="model-product__others" aria-labelledby="model-others">
                <h3 class="model-product__heading" id="model-others">
                  Providers with this model
                </h3>
                <OffersTable label="Providers with this model" />
                <PriceSource />
              </section>
            </>
          )}
        </Show>

        <Show when={!focus() && usage().length > 0}>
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
                        <PayTag type={row.auth_type} label={PAYMENT_LABELS[row.auth_type]} />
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

    const Tab: Component<{ id: string }> = () => (
      <Show
        when={keyList()}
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
          <ModelUsage
            item={item()}
            offer={focus()}
            keys={list()}
            store={store}
            connection={usageConnection}
            onConnection={setUsageConnection}
            onReplace={() => open('replace', item().id)}
          />
        )}
      </Show>
    );

    return {
      description: () => describeModel(item()),
      facts: () => {
        const offer = focus();
        const summary = priceSummary(item());
        const price = !offer
          ? { text: summary.text, hint: summary.hint }
          : { text: offer.auth_type === 'api_key' ? offerPrice(offer) : 'Included' };
        const context = offer?.context_window ?? item().context_window;
        return [
          { label: 'Price', value: price.text === '—' ? UNKNOWN : price.text, hint: price.hint },
          { label: 'Context', value: context ? `${formatContext(context)} tokens` : UNKNOWN },
          {
            label: 'Returns',
            value: UNKNOWN,
            tags: item().output_modalities?.map((modality) => ({
              label: OUTPUT_LABELS[modality],
              svg: OUTPUT_ICONS[modality],
            })),
          },
          {
            label: 'Features',
            value: UNKNOWN,
            tags: item().features.map((feature) => ({
              label: FEATURE_LABELS[feature],
              svg: FEATURE_ICONS[feature],
            })),
          },
        ];
      },
      // Get until a connection serves it, Use until a key routes to it, then nothing.
      // On the page of an offer a connection serves, the status switch turns it on, not Get.
      action: () => {
        const offer = focus();
        if (offer && offerState(offer) === 'available') {
          return { label: 'Get this model', run: () => getFrom(offer) };
        }
        if (offer && offerState(offer) === 'ready') return null;
        if (!item().active) {
          const chosen = chooseOffer(item());
          return chosen ? { label: 'Get this model', run: () => getFrom(chosen) } : null;
        }
        if (!keys.latest || using().length > 0) return null;
        return { label: 'Use this model', run: () => open('route', item().id) };
      },
      status: () => {
        const offer = focus();
        if (!offer || offerState(offer) === 'available') return null;
        const on = isOfferActive(offer);
        return {
          on,
          name: `Status of ${item().name} with ${offer.provider_name}`,
          flip: () => void (on ? turnOff(offer) : turnOn(offer)),
        };
      },
      busy,
      tabs: () => {
        // A key uses it, or it served requests in the last 30 days.
        const shown = item().active && (using().length > 0 || usage().length > 0);
        return shown ? [{ id: 'usage', label: 'Usage' }] : [];
      },
      About,
      Tab,
    };
  },
};
