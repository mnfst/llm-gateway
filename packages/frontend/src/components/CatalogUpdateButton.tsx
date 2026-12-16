import { createResource, createSignal, Show, type Component } from 'solid-js';
import { checkIsSelfHosted } from '../services/setup-status.js';
import { refreshModelCatalog } from '../services/api/provider-catalog.js';
import { loadProviderCatalog } from '../services/provider-catalog-store.js';
import { toast } from '../services/toast-store.js';

/**
 * Self-hosted only: fetch Manifest's model catalog now rather than at the next
 * 15-minute poll, so a provider or model published minutes ago shows up
 * without restarting the gateway.
 */
const CatalogUpdateButton: Component<{ onUpdated?: () => void }> = (props) => {
  const [selfHosted] = createResource(checkIsSelfHosted);
  const [busy, setBusy] = createSignal(false);

  const check = async () => {
    setBusy(true);
    try {
      const result = await refreshModelCatalog();
      if (!result.enabled) {
        toast.warning('The model catalog is turned off on this install (MODEL_CATALOG_DISABLED).');
      } else if (result.lastError) {
        toast.error(`Could not reach the model catalog: ${result.lastError}`);
      } else if (result.applied) {
        await loadProviderCatalog(true);
        props.onUpdated?.();
        toast.success(`Model catalog updated to version ${result.version}.`);
      } else {
        toast.success(`Already up to date (version ${result.version}).`);
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Show when={selfHosted()}>
      <button
        class="btn btn--outline btn--sm"
        disabled={busy()}
        onClick={() => void check()}
        title="Providers and model lists come from Manifest's catalog, checked every 15 minutes."
      >
        {busy() ? 'Checking…' : 'Check for model updates'}
      </button>
    </Show>
  );
};

export default CatalogUpdateButton;
