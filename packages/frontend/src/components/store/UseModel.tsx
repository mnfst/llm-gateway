import { A } from '@solidjs/router';
import { createResource, createSignal, Show, type Component } from 'solid-js';
import type { ModelItem, ModelKey } from 'manifest-shared';
import { getAgentKey } from '../../services/api/agents.js';
import { installOrigin } from '../../services/install-endpoints.js';
import { keyIcon } from '../../services/key-icon.js';
import { offerState, sortOffers } from '../../services/model-product.js';
import { PAYMENT_LABELS } from '../../services/store-view.js';
import FrameworkSnippets from '../FrameworkSnippets.jsx';
import Select from '../Select.jsx';

/** How to call the model: the gateway's address, a key, and code ready to paste. */
const UseModel: Component<{ item: ModelItem; keys: ModelKey[] }> = (props) => {
  const [pickedKey, setPickedKey] = createSignal<string>();
  const [pickedOffer, setPickedOffer] = createSignal<string>();

  const keys = () => props.keys.filter((key) => key.can_use);
  const key = () => keys().find(({ name }) => name === pickedKey()) ?? keys()[0];
  const [secret] = createResource(
    () => key()?.name,
    async (name) => ({ ...(await getAgentKey(name)), name }),
  );
  // Another key never shows the secret of the one before it.
  const shownSecret = () => {
    const read = secret.error ? undefined : secret();
    return read?.name === key()?.name ? read : undefined;
  };

  const offers = () =>
    sortOffers(props.item.offers).filter(
      (offer) => offer.request_model !== null && offerState(offer) === 'active',
    );
  const requestModel = () => pickedOffer() ?? offers()[0]?.request_model ?? props.item.id;

  return (
    <Show
      when={key()}
      fallback={
        <p class="model-product__none">
          No key can use this model yet. <A href="/keys">Create a key</A>, or turn the provider on
          in a key's Providers tab.
        </p>
      }
    >
      {(chosen) => (
        <div class="use-model">
          <div class="use-model__choices">
            <span>Call it with the key</span>
            <Select
              label="Key"
              value={chosen().name}
              onChange={setPickedKey}
              options={keys().map(({ name, display_name, platform }) => ({
                value: name,
                label: display_name,
                icon: <img src={keyIcon(platform, null)} alt="" width="16" height="16" />,
              }))}
            />
            <Show when={offers().length > 1}>
              <span>served by</span>
              <Select
                label="Served by"
                value={requestModel()}
                onChange={setPickedOffer}
                options={offers().map((offer) => ({
                  value: offer.request_model!,
                  label: `${offer.provider_name} · ${PAYMENT_LABELS[offer.auth_type]}`,
                }))}
              />
            </Show>
          </div>
          <FrameworkSnippets
            apiKey={shownSecret()?.apiKey ?? null}
            keyPrefix={shownSecret()?.keyPrefix ?? null}
            baseUrl={`${installOrigin()}/v1`}
            hideFullKey
            model={requestModel()}
          />
        </div>
      )}
    </Show>
  );
};

export default UseModel;
