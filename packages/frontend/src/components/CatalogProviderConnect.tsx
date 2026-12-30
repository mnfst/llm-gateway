import { createSignal, Show, type Component } from 'solid-js';
import { connectCatalogProvider } from '../services/api/provider-catalog.js';
import type { ProviderDef } from '../services/providers.js';
import { toast } from '../services/toast-store.js';

interface Props {
  provider: ProviderDef;
  onConnected: () => void;
  onClose: () => void;
}

/**
 * Connect dialog for a provider Manifest's catalog offers without dedicated
 * setup: paste a key, Manifest stores it encrypted and keeps the provider's
 * model list in step with the catalog.
 */
const CatalogProviderConnect: Component<Props> = (props) => {
  const [key, setKey] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const canSubmit = () => key().trim().length >= props.provider.minKeyLength && !saving();

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await connectCatalogProvider(props.provider.id, key().trim());
      toast.success(`${props.provider.name} connected`);
      props.onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not connect the provider');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      class="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onClose();
      }}
    >
      <div
        class="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={`Connect ${props.provider.name}`}
        style="max-width: 480px;"
      >
        <div class="routing-modal__header" style="border: none; padding: 0; margin-bottom: 20px;">
          <div>
            <div class="routing-modal__title">Connect {props.provider.name}</div>
            <div class="routing-modal__subtitle">
              {props.provider.subtitle || 'Pay per token with your own key'}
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
              API key
            </label>
            <input
              id="catalog-connect-key"
              ref={(input) => queueMicrotask(() => input.focus())}
              class="provider-detail__input"
              type="password"
              autocomplete="off"
              placeholder={props.provider.keyPlaceholder}
              value={key()}
              onInput={(e) => setKey(e.currentTarget.value)}
            />
            <Show when={props.provider.catalogKeyUrl}>
              <p class="provider-detail__key-help">
                <a
                  class="provider-detail__key-help-link"
                  href={props.provider.catalogKeyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Get {props.provider.name} API key
                </a>
              </p>
            </Show>
          </div>
          <Show when={error()}>
            <p class="provider-detail__error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="modal-card__footer">
            <button type="button" class="btn btn--outline btn--sm" onClick={() => props.onClose()}>
              Cancel
            </button>
            <button type="submit" class="btn btn--primary btn--sm" disabled={!canSubmit()}>
              {saving() ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CatalogProviderConnect;
