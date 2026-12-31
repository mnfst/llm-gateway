import { createEffect, createMemo, createSignal, Show, type Component } from 'solid-js';
import { normalizeProviderName } from 'manifest-shared';
import { PROVIDERS, type ProviderDef } from '../services/providers.js';
import { getProvider } from '../services/provider-utils.js';
import { unlistedProviderDef } from '../services/provider-catalog-store.js';
import { type AuthType, type CustomProviderData, type RoutingProvider } from '../services/api.js';
import type { CustomProviderPrefill, ProviderDeepLink } from '../services/routing-params.js';
import CustomProviderForm from './CustomProviderForm.js';
import CopilotDeviceLogin from './CopilotDeviceLogin.js';
import LocalServerDetailView from './LocalServerDetailView.js';
import ProviderDetailView from './ProviderDetailView.js';

export interface ProviderSelectContentProps {
  agentName: string;
  providers: RoutingProvider[];
  customProviders?: CustomProviderData[];
  customProviderPrefill?: CustomProviderPrefill | null;
  providerDeepLink?: ProviderDeepLink | null;
  /** The only models to use on the new connection. Every model when left out. */
  models?: string[];
  onUpdate: () => void | Promise<void>;
  onPollProviders?: () => void | Promise<void>;
  onClose: () => void;
}

const ProviderSelectContent: Component<ProviderSelectContentProps> = (props) => {
  const deepLink = props.providerDeepLink;
  // A saved connection stays manageable when the catalog no longer lists its provider.
  const unlisted = (id: string) =>
    !id.startsWith('custom:') && props.providers.some((p) => p.provider === id)
      ? unlistedProviderDef(id)
      : null;
  const deepLinkProv = deepLink
    ? (getProvider(deepLink.providerId) ?? unlisted(deepLink.providerId))
    : null;
  const deepLinkLocalProvider =
    deepLink?.authType === 'local' && deepLinkProv?.defaultLocalPort ? deepLinkProv : null;
  // A `custom:<id>` deep link can't resolve to a standard PROVIDERS entry; it
  // targets a custom provider whose editor we open directly (see the effect below openLocalServer).
  const deepLinkCustomId = deepLink?.providerId.startsWith('custom:')
    ? deepLink.providerId.slice('custom:'.length)
    : null;

  const [selectedProvider, setSelectedProvider] = createSignal<string | null>(
    deepLinkLocalProvider ? null : (deepLinkProv?.id ?? null),
  );
  const [selectedAuthType] = createSignal<AuthType>(
    deepLink?.authType ?? (deepLinkProv?.subscriptionOnly ? 'subscription' : 'api_key'),
  );
  const [showCustomForm, setShowCustomForm] = createSignal(!!props.customProviderPrefill);
  const [tilePrefill, setTilePrefill] = createSignal<CustomProviderPrefill | null>(null);
  const [editingCustomProvider, setEditingCustomProvider] = createSignal<CustomProviderData | null>(
    null,
  );
  const [localServerProvider, setLocalServerProvider] = createSignal<ProviderDef | null>(
    deepLinkLocalProvider,
  );
  const [localServerEditData, setLocalServerEditData] = createSignal<
    CustomProviderData | undefined
  >(undefined);
  const savedLocalServer = createMemo(() => {
    const provider = localServerProvider();
    if (!provider) return undefined;
    return (
      localServerEditData() ??
      props.customProviders?.find(
        (custom) => custom.name.toLowerCase() === provider.name.toLowerCase(),
      )
    );
  });
  const localServerDetail = () => {
    const provider = localServerProvider();
    if (!provider || showCustomForm() || editingCustomProvider()) return undefined;
    return { provider, editData: savedLocalServer() };
  };
  const [busy, setBusy] = createSignal(false);
  const [keyInput, setKeyInput] = createSignal('');
  const [editing, setEditing] = createSignal(false);
  const [validationError, setValidationError] = createSignal<string | null>(null);

  const getProviderByAuth = (provId: string, authType: AuthType) =>
    props.providers.find((p) => p.provider === provId && p.auth_type === authType);

  const getActiveProviderKeys = (provId: string, authType: AuthType) =>
    props.providers
      .filter(
        (p) => p.provider === provId && p.auth_type === authType && p.is_active && p.has_api_key,
      )
      .slice()
      .sort((a, b) => a.priority - b.priority);

  const isSubscriptionWithToken = (provId: string): boolean => {
    const p = getProviderByAuth(provId, 'subscription');
    return !!p && p.is_active && p.has_api_key;
  };

  const resetToList = () => {
    setSelectedProvider(null);
    setShowCustomForm(false);
    setTilePrefill(null);
    setEditingCustomProvider(null);
    setLocalServerProvider(null);
    setLocalServerEditData(undefined);
    setKeyInput('');
    setEditing(false);
    setValidationError(null);
  };

  const goBack = () => {
    // Opened on one form, there is no "list view" to go back to: close instead.
    if (deepLink || props.customProviderPrefill) {
      props.onClose();
      return;
    }
    resetToList();
  };

  // Kept as an alias of goBack so callers that finish a flow (create /
  // delete / connect) don't have to know how back-nav works.
  const completeToList = () => {
    resetToList();
  };

  const openCustomForm = (prefill?: CustomProviderPrefill) => {
    setTilePrefill(prefill ?? null);
    setShowCustomForm(true);
  };

  const openEditCustom = (cp: CustomProviderData) => {
    const normalized = normalizeProviderName(cp.name);
    const localProv = PROVIDERS.find(
      (p) => p.defaultLocalPort && normalizeProviderName(p.name) === normalized,
    );
    if (localProv) {
      setLocalServerProvider(localProv);
      setLocalServerEditData(cp);
      return;
    }
    setEditingCustomProvider(cp);
  };

  // Custom-provider deep link: open the custom editor for the matching id
  // instead of leaving the modal on the provider list (which can't resolve a
  // `custom:` id). An effect (not onMount) covers custom providers that load
  // asynchronously after the modal opens; the guard fires it at most once.
  // Declared after openEditCustom and the signals it sets: the effect can run
  // synchronously at creation, which would otherwise hit them in their TDZ.
  let customDeepLinkOpened = false;
  if (deepLinkCustomId) {
    createEffect(() => {
      if (customDeepLinkOpened) return;
      const cp = (props.customProviders ?? []).find((c) => c.id === deepLinkCustomId);
      if (cp) {
        customDeepLinkOpened = true;
        openEditCustom(cp);
      }
    });
  }

  return (
    <>
      <Show keyed when={localServerDetail()}>
        {({ provider, editData }) => (
          <div class="provider-modal__view provider-modal__view--from-right">
            <LocalServerDetailView
              agentName={props.agentName}
              provider={provider}
              editData={editData}
              onConnected={() => {
                goBack();
                props.onUpdate();
              }}
              onBack={goBack}
              onOpenCustomForm={() => {
                setLocalServerProvider(null);
                openCustomForm();
              }}
            />
          </div>
        )}
      </Show>

      {/* -- Custom Provider Form View (create or edit) -- */}
      <Show when={(showCustomForm() || editingCustomProvider()) && !localServerProvider()}>
        <div class="provider-modal__view provider-modal__view--from-right">
          <CustomProviderForm
            agentName={props.agentName}
            initialData={editingCustomProvider() ?? undefined}
            prefill={
              !editingCustomProvider()
                ? (tilePrefill() ?? props.customProviderPrefill ?? undefined)
                : undefined
            }
            onCreated={() => {
              completeToList();
              props.onUpdate();
            }}
            onBack={goBack}
            onDeleted={() => {
              completeToList();
              props.onUpdate();
            }}
          />
        </div>
      </Show>

      {/* List view with tabs removed. Connection now happens via deep-link
           from the Models page. */}

      {/* -- Device Login Detail View (Copilot) -- */}
      <Show
        when={
          selectedProvider() !== null &&
          !showCustomForm() &&
          !editingCustomProvider() &&
          getProvider(selectedProvider())?.deviceLogin
        }
      >
        <div class="provider-modal__view provider-modal__view--from-right">
          <CopilotDeviceLogin
            agentName={props.agentName}
            models={props.models}
            connected={isSubscriptionWithToken(selectedProvider()!)}
            activeKeys={getActiveProviderKeys(selectedProvider()!, 'subscription')}
            onBack={goBack}
            onConnected={async () => {
              await props.onUpdate();
              goBack();
            }}
            onUpdated={props.onUpdate}
            onDisconnected={() => {
              goBack();
              props.onUpdate();
            }}
          />
        </div>
      </Show>

      {/* -- Detail View (API Key / Token) -- */}
      <Show
        when={
          selectedProvider() !== null &&
          !showCustomForm() &&
          !editingCustomProvider() &&
          !getProvider(selectedProvider())?.deviceLogin
        }
      >
        <div class="provider-modal__view provider-modal__view--from-right">
          <ProviderDetailView
            provId={selectedProvider()!}
            agentName={props.agentName}
            models={props.models}
            providers={props.providers}
            selectedAuthType={selectedAuthType}
            busy={busy}
            setBusy={setBusy}
            keyInput={keyInput}
            setKeyInput={setKeyInput}
            editing={editing}
            setEditing={setEditing}
            validationError={validationError}
            setValidationError={setValidationError}
            onBack={goBack}
            onUpdate={props.onUpdate}
            onPollProviders={props.onPollProviders}
            onClose={props.onClose}
          />
        </div>
      </Show>
    </>
  );
};

export default ProviderSelectContent;
