import { createSignal, Show, type Component } from 'solid-js';
import type {
  AuthType,
  AvailableModel,
  CustomProviderData,
  ModelRoute,
  RequestParamDefaults,
  ResponseMode,
  RoutingProvider,
} from '../services/api.js';
import {
  type HeaderTier,
  resetHeaderTier,
  setHeaderTierFallbacks,
  clearHeaderTierFallbacks,
} from '../services/api/header-tiers.js';
import { providerIcon, customProviderLogo } from './ProviderIcon.js';
import { authBadgeFor } from './AuthBadge.js';
import {
  resolveProviderId,
  inferProviderFromModel,
  pricePerM,
  usedKeyLabelsForModelInTier,
  activeRouteKeys,
  routeKeySelectionForModel,
} from '../services/routing-utils.js';
import { customProviderColor, formatPerRequestCost } from '../services/formatters.js';
import { PROVIDERS } from '../services/providers.js';
import FallbackList from './FallbackList.js';
import ModelParamsAffordance from './ModelParamsAffordance.jsx';
import ModelPickerModal from './ModelPickerModal.js';
import HeaderTierSnippetModal from './HeaderTierSnippetModal.js';
import RouteKeyChip from './RouteKeyChip.js';
import ModelDeprecationTag from './ModelDeprecationTag.jsx';
import KeyPickerModal from './KeyPickerModal.js';
import { toast } from '../services/toast-store.js';
import { modelNameTitle } from '../services/model-name-title.js';
import { modelParamsScopeForHeaderTier } from 'manifest-shared';

function providerIdForModel(model: string, apiModels: AvailableModel[]): string | undefined {
  const m =
    apiModels.find((x) => x.model_name === model) ??
    apiModels.find((x) => x.model_name.startsWith(model + '-'));
  if (m) {
    const dbId = resolveProviderId(m.provider);
    if (dbId && dbId !== 'openrouter' && PROVIDERS.find((p) => p.id === dbId)) return dbId;
    const prefixId = inferProviderFromModel(m.model_name);
    if (prefixId && PROVIDERS.find((p) => p.id === prefixId)) return prefixId;
    return dbId ?? prefixId;
  }
  const prefix = inferProviderFromModel(model);
  if (prefix && PROVIDERS.find((p) => p.id === prefix)) return prefix;
  return undefined;
}

function providerDisplayName(providerId: string, customProviders: CustomProviderData[]): string {
  if (providerId.startsWith('custom:')) {
    const id = providerId.slice('custom:'.length);
    const cp = customProviders.find((p) => p.id === id);
    if (cp) return cp.name;
  }
  return PROVIDERS.find((p) => p.id === providerId)?.name ?? providerId;
}

interface Props {
  agentName: string;
  tier: HeaderTier;
  models: AvailableModel[];
  customProviders: CustomProviderData[];
  connectedProviders: RoutingProvider[];
  onOverride: (
    model: string,
    provider: string,
    authType?: AuthType,
    providerKeyLabel?: string,
  ) => void | Promise<void>;
  onFallbacksUpdate: (fallbacks: string[], routes?: ModelRoute[] | null) => void;
  onEdit?: () => void;
  onDisable?: () => void;
  changingResponseMode?: boolean;
  onResponseModeChange?: (mode: ResponseMode) => void | Promise<void>;
  /**
   * Per-route params getter, threaded from the routing page boundary. When
   * present, the primary chip and every fallback row render a
   * `<ModelParamsAffordance>` for their own `(provider, authType, model)`
   * tuple. Closes the gap where the custom (header-tier) routing surface
   * had no params support at all.
   */
  getModelParams?: (
    scope: string,
    provider: string,
    authType: AuthType,
    model: string,
  ) => RequestParamDefaults | null;
  setModelParams?: (
    scope: string,
    provider: string,
    authType: AuthType,
    model: string,
    params: RequestParamDefaults | null,
  ) => Promise<unknown>;
}

const HeaderTierCard: Component<Props> = (props) => {
  type PickerMode = 'primary' | 'fallback' | null;
  interface PendingKeyPick {
    mode: Exclude<PickerMode, null>;
    model: string;
    provider: string;
    authType?: AuthType;
    keys: RoutingProvider[];
  }
  const [pickerMode, setPickerMode] = createSignal<PickerMode>(null);
  const [pendingKeyPick, setPendingKeyPick] = createSignal<PendingKeyPick | null>(null);
  const [snippetOpen, setSnippetOpen] = createSignal(false);
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [resetting, setResetting] = createSignal(false);

  const currentModel = (): string | null => props.tier.override_route?.model ?? null;
  const fallbacks = (): string[] => props.tier.fallback_routes?.map((r) => r.model) ?? [];

  const providerId = (): string | undefined => {
    const m = currentModel();
    if (!m) return undefined;
    if (props.tier.override_route?.provider) {
      return props.tier.override_route.provider.toLowerCase();
    }
    return providerIdForModel(m, props.models);
  };

  const modelInfo = (): AvailableModel | undefined => {
    const m = currentModel();
    if (!m) return undefined;
    return (
      props.models.find((x) => x.model_name === m) ??
      props.models.find((x) => x.model_name.startsWith(m + '-'))
    );
  };

  const modelLabel = (): string => modelInfo()?.display_name ?? currentModel() ?? '';
  const isStreamMode = (): boolean => props.tier.response_mode === 'stream';
  const primarySkipped = (): boolean =>
    isStreamMode() && !(modelInfo()?.capabilities?.includes('stream') ?? false);

  const priceLabel = (): string => {
    const info = modelInfo();
    if (!info) return '';
    return `${pricePerM(info.input_price_per_token)} in · ${pricePerM(info.output_price_per_token)} out per 1M`;
  };

  const effectiveAuth = (): AuthType | null => {
    if (props.tier.override_route?.authType) return props.tier.override_route.authType;
    const id = providerId();
    if (!id) return null;
    const provs = props.connectedProviders.filter(
      (p) => p.provider.toLowerCase() === id.toLowerCase(),
    );
    // Precedence subscription > api_key > local. Keep the "you already pay a
    // sub" signal on top so a user with both a subscription and a local
    // Ollama connection sees the subscription badge first; local is the
    // weakest signal and only wins when it's the sole connection.
    if (provs.some((p) => p.auth_type === 'subscription')) return 'subscription';
    if (provs.some((p) => p.auth_type === 'api_key')) return 'api_key';
    if (provs.some((p) => p.auth_type === 'local')) return 'local';
    return null;
  };

  const customProviderForId = (id: string | undefined): CustomProviderData | undefined => {
    if (!id?.startsWith('custom:')) return undefined;
    return props.customProviders.find((p) => `custom:${p.id}` === id);
  };

  const primaryKeys = (): RoutingProvider[] => {
    const id = providerId();
    const auth = effectiveAuth();
    if (!id || !auth || auth === 'local') return [];
    return activeRouteKeys(props.connectedProviders, id, auth);
  };

  const handlePrimaryKeyPick = async (label: string | null): Promise<void> => {
    const route = props.tier.override_route;
    const provider = providerId() ?? route?.provider;
    const auth = effectiveAuth() ?? route?.authType;
    if (!route || !provider || !auth) return;
    await props.onOverride(route.model, provider, auth, label ?? undefined);
  };

  const addFallbackRoute = async (
    model: string,
    provider: string,
    authType: AuthType | undefined,
    keyLabel?: string,
  ): Promise<void> => {
    const next = [...fallbacks(), model];
    const currentRoutes = props.tier.fallback_routes ?? [];
    const effectiveAuth = authType ?? 'api_key';
    const nextRoute: ModelRoute = keyLabel
      ? { provider, authType: effectiveAuth, model, keyLabel }
      : { provider, authType: effectiveAuth, model };
    const nextRoutes = [...currentRoutes, nextRoute];
    try {
      await setHeaderTierFallbacks(props.agentName, props.tier.id, next, nextRoutes);
      props.onFallbacksUpdate(next, nextRoutes);
      toast.success('Fallback added');
    } catch {
      toast.error('Failed to add fallback');
    }
  };

  const completePickerSelection = async (
    mode: Exclude<PickerMode, null>,
    model: string,
    provider: string,
    authType?: AuthType,
    keyLabel?: string,
  ): Promise<void> => {
    if (mode === 'primary') {
      if (keyLabel === undefined) await props.onOverride(model, provider, authType);
      else await props.onOverride(model, provider, authType, keyLabel);
      return;
    }
    await addFallbackRoute(model, provider, authType, keyLabel);
  };

  const handlePickerSelect = async (
    _tierId: string,
    model: string,
    provider: string,
    authType?: AuthType,
  ): Promise<void> => {
    const mode = pickerMode();
    setPickerMode(null);
    if (!mode) return;
    const effectiveAuth = authType ?? 'api_key';
    const selection = routeKeySelectionForModel({
      providers: props.connectedProviders,
      tier: props.tier,
      modelName: model,
      providerId: provider,
      authType: effectiveAuth,
      slot: mode,
    });
    if (selection.exhausted) return;
    if (selection.autoLabel) {
      await completePickerSelection(mode, model, provider, authType, selection.autoLabel);
      return;
    }
    if (!selection.needsChoice) {
      await completePickerSelection(mode, model, provider, authType);
      return;
    }
    setPendingKeyPick({ mode, model, provider, authType, keys: selection.keys });
  };

  const handlePendingKeyPick = (label: string | null): void => {
    const pending = pendingKeyPick();
    if (!pending) return;
    setPendingKeyPick(null);
    void completePickerSelection(
      pending.mode,
      pending.model,
      pending.provider,
      pending.authType,
      label ?? undefined,
    );
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      await resetHeaderTier(props.agentName, props.tier.id);
      props.onFallbacksUpdate([]);
    } catch {
      // silent
    } finally {
      setResetting(false);
    }
  };

  return (
    <div class="routing-card routing-card--header-tier">
      <div class="routing-card__header">
        <span class="routing-card__tier header-tier-card__title">
          <span class="header-tier-card__name">{props.tier.name}</span>
          <div class="header-tier-card__kebab">
            <button
              type="button"
              class="header-tier-card__icon-btn"
              onClick={() => setMenuOpen(!menuOpen())}
              aria-label={`Options for ${props.tier.name}`}
              title="Options"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="16"
                height="16"
                fill="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4m0 6c-1.08 0-2-.92-2-2s.92-2 2-2 2 .92 2 2-.92 2-2 2" />
                <path d="m20.42 13.4-.51-.29c.05-.37.08-.74.08-1.11s-.03-.74-.08-1.11l.51-.29c.96-.55 1.28-1.78.73-2.73l-1-1.73a2.006 2.006 0 0 0-2.73-.73l-.53.31c-.58-.46-1.22-.83-1.9-1.11v-.6c0-1.1-.9-2-2-2h-2c-1.1 0-2 .9-2 2v.6c-.67.28-1.31.66-1.9 1.11l-.53-.31c-.96-.55-2.18-.22-2.73.73l-1 1.73c-.55.96-.22 2.18.73 2.73l.51.29c-.05.37-.08.74-.08 1.11s.03.74.08 1.11l-.51.29c-.96.55-1.28 1.78-.73 2.73l1 1.73c.55.95 1.78 1.28 2.73.73l.53-.31c.58.46 1.22.83 1.9 1.11v.6c0 1.1.9 2 2 2h2c1.1 0 2-.9 2-2v-.6a8.7 8.7 0 0 0 1.9-1.11l.53.31c.95.55 2.18.22 2.73-.73l1-1.73c.55-.96.22-2.18-.73-2.73m-2.59-2.78c.11.45.17.92.17 1.38s-.06.92-.17 1.38a1 1 0 0 0 .47 1.11l1.12.65-1 1.73-1.14-.66c-.38-.22-.87-.16-1.19.14-.68.65-1.51 1.13-2.38 1.4-.42.13-.71.52-.71.96v1.3h-2v-1.3c0-.44-.29-.83-.71-.96-.88-.27-1.7-.75-2.38-1.4a1.01 1.01 0 0 0-1.19-.15l-1.14.66-1-1.73 1.12-.65c.39-.22.58-.68.47-1.11-.11-.45-.17-.92-.17-1.38s.06-.93.17-1.38A1 1 0 0 0 5.7 9.5l-1.12-.65 1-1.73 1.14.66c.38.22.87.16 1.19-.14.68-.65 1.51-1.13 2.38-1.4.42-.13.71-.52.71-.96v-1.3h2v1.3c0 .44.29.83.71.96.88.27 1.7.75 2.38 1.4.32.31.81.36 1.19.14l1.14-.66 1 1.73-1.12.65c-.39.22-.58.68-.47 1.11Z" />
              </svg>
            </button>
            <Show when={menuOpen()}>
              <div class="header-tier-card__menu" onMouseLeave={() => setMenuOpen(false)}>
                <button
                  type="button"
                  class="header-tier-card__menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setSnippetOpen(true);
                  }}
                >
                  Send this header
                </button>
                <Show when={props.onEdit}>
                  <button
                    type="button"
                    class="header-tier-card__menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      props.onEdit?.();
                    }}
                  >
                    Edit tier
                  </button>
                </Show>
                <Show when={props.onDisable}>
                  <button
                    type="button"
                    class="header-tier-card__menu-item header-tier-card__menu-item--danger"
                    onClick={() => {
                      setMenuOpen(false);
                      props.onDisable?.();
                    }}
                  >
                    Disable
                  </button>
                </Show>
              </div>
            </Show>
          </div>
        </span>
        <Show
          when={currentModel()}
          fallback={
            <button class="routing-card__header-add" onClick={() => setPickerMode('primary')}>
              + Add model
            </button>
          }
        >
          <button
            class="routing-card__header-action routing-card__header-action--danger"
            onClick={handleReset}
            disabled={resetting()}
          >
            {resetting() ? (
              <span class="spinner" style="width: 12px; height: 12px;" />
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="12"
                height="12"
                fill="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="m7.77,12.97c.49.41,1.23.06,1.23-.58v-2.4h6c2.21,0,4,1.79,4,4v5c0,.55.45,1,1,1s1-.45,1-1v-5c0-3.31-2.69-6-6-6h-6v-2.4c0-.64-.74-.98-1.23-.58l-4.08,3.4c-.36.3-.36.85,0,1.15l4.08,3.4Z" />
              </svg>
            )}
            Reset
          </button>
        </Show>
      </div>

      <code
        class="header-tier-card__rule"
        title={`${props.tier.header_key}: ${props.tier.header_value}`}
      >
        {props.tier.header_key}: {props.tier.header_value}
      </code>

      <div class="routing-card__body">
        <Show when={currentModel()}>
          {(modelName) => (
            <div
              class="routing-card__model-chip"
              classList={{ 'routing-card__model-chip--skipped': primarySkipped() }}
              title={primarySkipped() ? 'Skipped while Stream mode is active' : undefined}
              onClick={() => setPickerMode('primary')}
            >
              <div class="routing-card__chip-main">
                <div class="routing-card__override">
                  <Show
                    when={providerId()?.startsWith('custom:')}
                    fallback={
                      <Show when={providerId()}>
                        {(p) => (
                          <span class="routing-card__override-icon">
                            {providerIcon(p(), 14)}
                            {authBadgeFor(effectiveAuth(), 8)}
                          </span>
                        )}
                      </Show>
                    }
                  >
                    {(() => {
                      const cp = customProviderForId(providerId());
                      const color = customProviderColor(providerId()!.slice('custom:'.length));
                      return (
                        <span
                          class="routing-card__override-icon"
                          style={{
                            'background-color': color,
                            color: 'white',
                            display: 'inline-flex',
                            'align-items': 'center',
                            'justify-content': 'center',
                            width: '18px',
                            height: '18px',
                            'border-radius': '50%',
                            'font-size': '10px',
                            'font-weight': '600',
                          }}
                        >
                          {(() => {
                            const logo = cp ? customProviderLogo(cp.name, 14) : null;
                            return logo ?? (cp?.name ?? 'C').charAt(0).toUpperCase();
                          })()}
                        </span>
                      );
                    })()}
                  </Show>
                  <span
                    class="routing-card__main"
                    title={modelNameTitle(
                      modelLabel() || modelName(),
                      modelName(),
                      primarySkipped() ? 'Skipped while Stream mode is active' : null,
                    )}
                  >
                    {modelLabel() || modelName()}
                  </span>
                  <ModelDeprecationTag provider={providerId()} model={modelName()} />
                </div>
                <div style="display: flex; align-items: center; gap: 4px; flex-shrink: 0;">
                  <Show when={primaryKeys().length > 1}>
                    <RouteKeyChip
                      keys={primaryKeys()}
                      currentLabel={props.tier.override_route?.keyLabel ?? undefined}
                      modelLabel={modelLabel() || modelName()}
                      usedLabels={() =>
                        usedKeyLabelsForModelInTier(
                          props.tier,
                          modelName(),
                          'primary',
                          primaryKeys()[0]?.label,
                        )
                      }
                      buttonClass="routing-card__key-chip"
                      leadingMargin
                      stopPropagation
                      onPick={handlePrimaryKeyPick}
                    />
                  </Show>
                  <Show
                    when={
                      props.getModelParams &&
                      props.setModelParams &&
                      providerId() &&
                      effectiveAuth() &&
                      effectiveAuth() !== 'local'
                    }
                  >
                    <ModelParamsAffordance
                      provider={providerId()}
                      authType={(effectiveAuth() as AuthType) ?? undefined}
                      model={modelName()}
                      slotLabel={modelLabel() || modelName()}
                      scope={modelParamsScopeForHeaderTier(props.tier.id)}
                      agentName={props.agentName}
                      getParams={props.getModelParams!}
                      setParams={props.setModelParams!}
                    />
                  </Show>
                  <button
                    class="routing-card__chip-action"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPickerMode('primary');
                    }}
                    aria-label={`Change model for ${props.tier.name}`}
                  >
                    <span class="routing-tooltip">Change</span>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="12"
                      height="12"
                      fill="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path d="M5 21h14c1.1 0 2-.9 2-2v-7h-2v7H5V5h7V3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2" />
                      <path d="M7 13v3c0 .55.45 1 1 1h3c.27 0 .52-.11.71-.29l9-9a.996.996 0 0 0 0-1.41l-3-3a.996.996 0 0 0-1.41 0l-9.01 8.99A1 1 0 0 0 7 13m10-7.59L18.59 7 17.5 8.09 15.91 6.5zm-8 8 5.5-5.5 1.59 1.59-5.5 5.5H9z" />
                    </svg>
                  </button>
                </div>
              </div>
              <div class="routing-card__chip-footer">
                <Show
                  when={effectiveAuth() !== 'subscription'}
                  fallback={
                    <span class="routing-card__chip-meta">
                      <span class="routing-card__chip-price">
                        {formatPerRequestCost(modelInfo()?.cost_per_request) ??
                          'Included in subscription'}
                      </span>
                      <Show when={primarySkipped()}>
                        <span class="routing-card__skipped-badge">Skipped in Stream</span>
                      </Show>
                    </span>
                  }
                >
                  <span class="routing-card__chip-meta">
                    <span class="routing-card__chip-price">{priceLabel()}</span>
                    <Show when={primarySkipped()}>
                      <span class="routing-card__skipped-badge">Skipped in Stream</span>
                    </Show>
                  </span>
                </Show>
              </div>
            </div>
          )}
        </Show>
      </div>

      <Show when={currentModel()}>
        <div class="routing-card__right">
          <FallbackList
            agentName={props.agentName}
            tier={props.tier.id}
            fallbacks={fallbacks()}
            fallbackRoutes={props.tier.fallback_routes ?? null}
            tierData={() => props.tier}
            models={props.models}
            customProviders={props.customProviders}
            connectedProviders={props.connectedProviders}
            onUpdate={(updated, updatedRoutes) => props.onFallbacksUpdate(updated, updatedRoutes)}
            onAddFallback={() => setPickerMode('fallback')}
            persistFallbacks={(_agent, tierId, models, routes) =>
              setHeaderTierFallbacks(props.agentName, tierId, models, routes)
            }
            getModelParams={props.getModelParams}
            setModelParams={props.setModelParams}
            modelParamsScope={modelParamsScopeForHeaderTier(props.tier.id)}
            responseMode={props.tier.response_mode ?? 'buffered'}
            persistClearFallbacks={(_agent, tierId) =>
              clearHeaderTierFallbacks(props.agentName, tierId)
            }
          />
        </div>
      </Show>

      <Show when={pickerMode() !== null}>
        <ModelPickerModal
          tierId={props.tier.id}
          models={props.models}
          tiers={[]}
          customProviders={props.customProviders}
          connectedProviders={props.connectedProviders}
          requiredCapability={props.tier.response_mode === 'stream' ? 'stream' : undefined}
          onClose={() => setPickerMode(null)}
          onSelect={handlePickerSelect}
        />
      </Show>

      <Show when={pendingKeyPick()}>
        {(pending) => (
          <KeyPickerModal
            providerName={providerDisplayName(pending().provider, props.customProviders)}
            modelName={pending().model}
            keys={pending().keys}
            onPick={handlePendingKeyPick}
            onClose={() => setPendingKeyPick(null)}
          />
        )}
      </Show>

      <Show when={snippetOpen()}>
        <HeaderTierSnippetModal
          agentName={props.agentName}
          tier={props.tier}
          onClose={() => setSnippetOpen(false)}
        />
      </Show>
    </div>
  );
};

export default HeaderTierCard;
