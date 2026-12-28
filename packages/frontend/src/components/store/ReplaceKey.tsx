import { createSignal, Show, type Component } from 'solid-js';
import { connectProvider, refreshConnectionModels } from '../../services/api/routing.js';
import type { Connection } from '../../services/connections.js';
import { getRoutingProviderApiKeyUrl } from '../../services/provider-api-key-urls.js';
import { validateApiKey, validateSubscriptionKey } from '../../services/provider-utils.js';
import { PROVIDERS } from '../../services/providers.js';
import { toast } from '../../services/toast-store.js';

export interface ReplaceKeyProps {
  connection: Connection;
  /** The key the call goes through. The connection keeps its name, its history and its routes. */
  agentName: string;
  onDone: () => void;
}

const ReplaceKey: Component<ReplaceKeyProps> = (props) => {
  const [value, setValue] = createSignal('');
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const provider = () => PROVIDERS.find((p) => p.id === props.connection.provider);
  const subscription = () => props.connection.authType === 'subscription';
  const placeholder = () =>
    subscription() ? provider()?.subscriptionKeyPlaceholder : provider()?.keyPlaceholder;
  const keyUrl = () => getRoutingProviderApiKeyUrl(props.connection.provider);

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const apiKey = value().trim();
    const validate = subscription() ? validateSubscriptionKey : validateApiKey;
    const checked = provider() ? validate(provider()!, apiKey) : { valid: !!apiKey };
    if (!checked.valid) {
      setError(checked.error ?? 'API key is required');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await connectProvider(props.agentName, {
        provider: props.connection.provider,
        authType: props.connection.authType,
        label: props.connection.label,
        apiKey,
      });
    } catch {
      setBusy(false);
      return;
    }
    // Reading the models is what tells whether the provider takes the key.
    try {
      await refreshConnectionModels(props.connection.id);
      toast.success('Key replaced');
      props.onDone();
    } catch {
      setError(`The key is saved, but ${props.connection.name} did not list its models with it.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="replace-key" onSubmit={(event) => void save(event)}>
      <p>
        The new key takes the place of the old one. The connection keeps its name, its models, its
        routes and its history.
      </p>
      <label class="replace-key__field">
        <span>New {props.connection.name} API key</span>
        <input
          type="password"
          class="store-page__search"
          autocomplete="off"
          placeholder={placeholder() ?? 'API key'}
          aria-invalid={!!error()}
          aria-describedby="replace-key-error"
          value={value()}
          onInput={(event) => setValue(event.currentTarget.value)}
        />
      </label>
      <p id="replace-key-error" class="replace-key__error" role="alert">
        {error()}
      </p>
      <div class="replace-key__actions">
        <button type="submit" class="btn btn--primary btn--sm" disabled={busy()}>
          {busy() ? 'Checking the key…' : 'Replace key'}
        </button>
        <Show when={keyUrl()}>
          {(url) => (
            <a
              class="btn btn--ghost btn--sm"
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
            >
              Get a key ↗
            </a>
          )}
        </Show>
      </div>
    </form>
  );
};

export default ReplaceKey;
