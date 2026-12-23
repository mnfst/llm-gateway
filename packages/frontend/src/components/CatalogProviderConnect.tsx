import { createSignal, Show, type Component } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import { connectCatalogProvider } from '../services/api/provider-catalog.js';
import type { ProviderDef } from '../services/providers.js';
import { toast } from '../services/toast-store.js';

interface Props {
  provider: ProviderDef;
  authType: AuthType;
  onConnected: () => void;
  onClose: () => void;
}

/**
 * Connect form for a provider Manifest's catalog offers without dedicated
 * setup: paste a key (or plan token), Manifest stores it encrypted and keeps
 * the provider's model list in step with the catalog.
 */
const CatalogProviderConnect: Component<Props> = (props) => {
  const [key, setKey] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const isPlan = () => props.authType === 'subscription';
  const canSubmit = () => key().trim().length >= props.provider.minKeyLength && !saving();

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await connectCatalogProvider(props.provider.id, props.authType, key().trim());
      toast.success(`${props.provider.name} connected`);
      props.onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect the provider');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="catalog-connect">
      <div class="routing-modal__header" style="border: none; padding: 0; margin-bottom: 20px;">
        <div>
          <div class="routing-modal__title">Connect {props.provider.name}</div>
          <div class="routing-modal__subtitle">
            {props.provider.subtitle ||
              (isPlan() ? 'Use your plan with Manifest' : 'Pay per token with your own key')}
          </div>
        </div>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit()) void submit();
        }}
      >
        <div class="provider-detail__field">
          <label class="provider-detail__label" for="catalog-connect-key">
            {isPlan() ? 'Plan token' : 'API key'}
          </label>
          <input
            id="catalog-connect-key"
            class="provider-detail__input"
            type="password"
            autocomplete="off"
            placeholder={props.provider.keyPlaceholder}
            value={key()}
            onInput={(e) => setKey(e.currentTarget.value)}
          />
          <Show when={props.provider.catalogKeyUrl}>
            <p class="provider-detail__hint">
              <a href={props.provider.catalogKeyUrl} target="_blank" rel="noopener noreferrer">
                Get {isPlan() ? 'a token' : 'a key'} from {props.provider.name}
              </a>
            </p>
          </Show>
        </div>
        <Show when={error()}>
          <p class="provider-detail__error" role="alert">
            {error()}
          </p>
        </Show>
        <div style="display: flex; gap: 8px; justify-content: flex-end; margin-top: 20px;">
          <button type="button" class="btn btn--outline btn--sm" onClick={() => props.onClose()}>
            Cancel
          </button>
          <button type="submit" class="btn btn--primary btn--sm" disabled={!canSubmit()}>
            {saving() ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default CatalogProviderConnect;
