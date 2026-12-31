import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import {
  isModelSelected,
  settleSelection,
  withCatalogModels,
  type ModelSelection,
  type AllowedModel,
  type AuthType,
  type ModelModality,
} from 'manifest-shared';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { Agent } from '../entities/agent.entity';
import { AgentEnabledProvider } from '../entities/agent-enabled-provider.entity';
import { CustomProvider } from '../entities/custom-provider.entity';
import {
  ProviderModelFetcherService,
  PROVIDER_BLOCKLIST,
  PROVIDER_NON_CHAT,
  filterNonChatModels,
  type ProviderModelFetchOptions,
  ModelListUnavailableError,
} from './provider-model-fetcher.service';
import { ProviderModelRegistryService } from './provider-model-registry.service';
import { DiscoveredModel, DEFAULT_CONTEXT_WINDOW, ownModelsFirst } from './model-fetcher';
import { decryptWithAny, getDecryptionSecrets } from '../common/utils/crypto.util';
import { connectionEndpoint } from '../common/utils/compatible-endpoint';
import { computeQualityScore } from '../database/quality-score.util';
import { PricingSyncService } from '../database/pricing-sync.service';
import { ModelCatalogService } from '../model-catalog/model-catalog.service';
import {
  catalogAdditions,
  catalogModelList,
  withCatalogNames,
} from '../model-catalog/catalog-model-additions';
import { retiredFromPlan, stillServed } from '../model-catalog/catalog-connection';
import {
  ModelsDevSyncService,
  type ModelsDevModelEntry,
} from '../database/models-dev-sync.service';
import { parseOAuthTokenBlob } from '../routing/oauth/core';
import { getQwenCompatibleBaseUrl, isQwenResolvedEndpoint } from '../routing/qwen-region';
import {
  getBedrockMantleBaseUrl,
  isBedrockProvider,
  isBedrockRegion,
} from '../routing/bedrock-region';
import { MINIMAX_BASE_URLS } from '../routing/oauth/minimax/minimax-oauth-helpers';
import {
  getXiaomiTokenPlanBaseUrl,
  isXiaomiProviderId,
  isXiaomiTokenPlanRegion,
} from '../routing/xiaomi-region';
import { getZaiCodingPlanBaseUrl } from '../routing/zai-region';
import { CopilotTokenService } from '../routing/proxy/copilot-token.service';
import { ProviderParamSpecService } from '../routing/routing-core/provider-param-spec.service';
import { isRouteInLimit } from '../routing/routing-core/model-access';
import type { SubscriptionCatalogModel } from '../routing/routing-core/modelparams-model-listing';
import {
  findOpenRouterPrefix,
  lookupWithVariants,
  buildFallbackModels,
  buildModelsDevFallback,
  buildSubscriptionFallbackModels,
  reconcileCachedSubscriptionContextWindow,
  supplementWithKnownModels,
} from './model-fallback';
import { resolveMetadataEntry } from './metadata-identity';
import { lookupKnownPrice } from './known-model-prices';
import { lookupKnownModalities } from './known-model-modalities';
import { mergeModelCapabilities, modelSupportsStreaming } from './model-capabilities';
import {
  CLOUD_LOCAL_PROVIDER_MESSAGE,
  filterProvidersForDeployment,
  isProviderAvailableForDeployment,
} from '../common/utils/provider-availability';
// Import static helpers directly to avoid circular dependency with RoutingModule
const customProviderKey = (id: string) => `custom:${id}`;
const customModelKey = (id: string, modelName: string) => `custom:${id}/${modelName}`;

function isQwenProvider(providerId: string): boolean {
  const lower = providerId.toLowerCase();
  return lower === 'qwen' || lower === 'alibaba';
}

function modelsDevModelIdPrefix(providerId: string): string | undefined {
  const lower = providerId.toLowerCase();
  return lower === 'opencode-go' || lower === 'opencode-zen' ? lower : undefined;
}

function prefersModelsDevCatalog(providerId: string): boolean {
  const lower = providerId.toLowerCase();
  return lower === 'opencode-zen';
}

function nonChatFilterKey(providerId: string, authType: AuthType): string {
  const normalizedProvider = providerId.toLowerCase();
  if (authType !== 'subscription') return normalizedProvider;

  const subscriptionKey = `${normalizedProvider}-subscription`;
  if (PROVIDER_NON_CHAT[subscriptionKey] || PROVIDER_BLOCKLIST[subscriptionKey]) {
    return subscriptionKey;
  }
  return normalizedProvider;
}

function isCustomConnection(connection: TenantProvider): boolean {
  return connection.provider.startsWith('custom:');
}

/** A custom provider's models live on its own row, never in `cached_models`. */
function customProviderModels(custom: CustomProvider, authType: AuthType): DiscoveredModel[] {
  if (!Array.isArray(custom.models)) return [];
  const perToken = (perMillion: number | null | undefined) =>
    perMillion != null ? perMillion / 1_000_000 : null;
  return custom.models.map((m) => ({
    id: customModelKey(custom.id, m.model_name),
    displayName: m.model_name,
    provider: customProviderKey(custom.id),
    authType,
    contextWindow: m.runtime_context_window ?? m.context_window ?? DEFAULT_CONTEXT_WINDOW,
    ...(m.runtime_context_window != null && { contextWindowSource: 'runtime' as const }),
    inputPricePerToken: perToken(m.input_price_per_million_tokens),
    outputPricePerToken: perToken(m.output_price_per_million_tokens),
    capabilityReasoning: false,
    capabilityCode: false,
    qualityScore: 2,
    providerName: custom.name,
    ...(custom.alias ? { providerAlias: custom.alias } : {}),
  }));
}

/** The address of a provider that has one per region. */
function regionalEndpoint(
  provider: Pick<TenantProvider, 'provider' | 'auth_type' | 'region'>,
): string | undefined {
  if (
    provider.provider.toLowerCase() === 'minimax' &&
    provider.auth_type === 'api_key' &&
    provider.region === 'cn'
  ) {
    return `${MINIMAX_BASE_URLS.cn}/v1`;
  }
  if (isQwenProvider(provider.provider) && isQwenResolvedEndpoint(provider.region)) {
    return getQwenCompatibleBaseUrl(provider.region);
  }
  if (isBedrockProvider(provider.provider) && isBedrockRegion(provider.region)) {
    return getBedrockMantleBaseUrl(provider.region);
  }
  return undefined;
}

/** A list's model ids as one comparable value. */
function modelIds(models: readonly DiscoveredModel[] | null): string {
  return JSON.stringify((models ?? []).map((m) => m.id).sort());
}

/** 2-minute TTL for the per-agent discovered-model list, matching RoutingCacheService. */
const MODELS_CACHE_TTL_MS = 120_000;

interface ModelsCacheEntry {
  tenantId: string;
  data: DiscoveredModel[];
  expiresAt: number;
  /** The model catalog version the list was assembled with; a newer one makes it stale. */
  catalogVersion: number | null;
}

interface LimitCacheEntry {
  tenantId: string;
  data: AllowedModel[] | null;
  expiresAt: number;
}

interface DiscoverModelsOptions {
  forceRefresh?: boolean;
  skipModelsDevRefresh?: boolean;
  requireFreshModels?: boolean;
}

@Injectable()
export class ModelDiscoveryService {
  private readonly logger = new Logger(ModelDiscoveryService.name);

  // Per-agent cache for getModelsForAgent(). This is the hottest uncached DB
  // hit on the routing decision path (every override/specificity request calls
  // it via isModelAvailable / getModelForAgent). The cache lives here rather
  // than in RoutingCacheService to avoid a module-level circular dependency:
  // RoutingCoreModule already imports ModelDiscoveryModule, so the reverse edge
  // would form a cycle. Invalidation is driven by the discovery write path
  // (below) and by ResolveService bridging RoutingCacheService.invalidateAgent
  // to invalidate() — see ResolveService for the wiring.
  private readonly modelsCache = new Map<string, ModelsCacheEntry>();
  /** The limit of each key, dropped together with its model list. */
  private readonly limitCache = new Map<string, LimitCacheEntry>();

  constructor(
    @InjectRepository(TenantProvider)
    private readonly providerRepo: Repository<TenantProvider>,
    @InjectRepository(CustomProvider)
    private readonly customProviderRepo: Repository<CustomProvider>,
    private readonly fetcher: ProviderModelFetcherService,
    @Optional()
    @Inject(PricingSyncService)
    private readonly pricingSync: PricingSyncService | null,
    @Optional()
    @Inject(ModelsDevSyncService)
    private readonly modelsDevSync: ModelsDevSyncService | null,
    @Optional()
    @Inject(ProviderModelRegistryService)
    private readonly modelRegistry: ProviderModelRegistryService | null,
    @Optional()
    @Inject(CopilotTokenService)
    private readonly copilotTokenService: CopilotTokenService | null,
    @Optional()
    @InjectRepository(AgentEnabledProvider)
    private readonly enabledProviderRepo: Repository<AgentEnabledProvider> | null = null,
    @Optional()
    @Inject(ProviderParamSpecService)
    private readonly paramSpecs: ProviderParamSpecService | null = null,
    @Optional()
    @Inject(ModelCatalogService)
    private readonly modelCatalog: ModelCatalogService | null = null,
    @Optional()
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent> | null = null,
  ) {}

  /**
   * Subscription models modelparams.dev lists for this provider, minus the ids
   * the provider is known to refuse on a subscription (PROVIDER_BLOCKLIST).
   */
  private subscriptionCatalogModels(providerId: string): SubscriptionCatalogModel[] {
    const blocked = PROVIDER_BLOCKLIST[`${providerId.toLowerCase()}-subscription`];
    return (this.paramSpecs?.listSubscriptionModels(providerId) ?? []).filter(
      (model) => !blocked?.has(model.id),
    );
  }

  /**
   * Whether the provider rejects an API key outright (401), asked before the
   * key is saved. Any other answer, or none, says nothing about the key.
   */
  async refusesKey(provider: string, apiKey: string, region: string | null): Promise<boolean> {
    // Which region a Qwen key belongs to is only worked out when it is saved.
    if (isQwenProvider(provider) && !isQwenResolvedEndpoint(region)) return false;
    const endpoint = regionalEndpoint({ provider, auth_type: 'api_key', region });
    try {
      await this.fetcher.fetch(provider, apiKey, 'api_key', endpoint, { requireAnswer: true });
      return false;
    } catch (err) {
      return err instanceof ModelListUnavailableError && err.status === 401;
    }
  }

  async discoverModels(
    provider: TenantProvider,
    options: DiscoverModelsOptions = {},
  ): Promise<DiscoveredModel[]> {
    if (!isProviderAvailableForDeployment(provider.provider)) return [];
    if (connectionEndpoint(provider.provider, provider.region)) {
      const { provider: id, auth_type } = provider;
      const entries = this.modelCatalog?.modelsFor(id, auth_type) ?? [];
      return this.storeModels(provider, catalogModelList(entries, id, auth_type), options);
    }
    let apiKey = '';
    let endpointOverride: string | undefined;
    const lowerProvider = provider.provider.toLowerCase();
    const hasCachedModels = !!provider.cached_models?.length;
    if (provider.api_key_encrypted) {
      try {
        apiKey = decryptWithAny(provider.api_key_encrypted, getDecryptionSecrets()).plaintext;
      } catch {
        this.logger.warn(`Failed to decrypt key for provider ${provider.provider}`);
        if (options.requireFreshModels) throw new Error('Could not decrypt connection credentials');
        return [];
      }
    }

    // OAuth-backed subscription providers store an encrypted token blob.
    // Unwrap it so model discovery can call the provider-native /models endpoint.
    if (provider.auth_type === 'subscription' && apiKey) {
      if (
        lowerProvider === 'openai' ||
        lowerProvider === 'anthropic' ||
        lowerProvider === 'minimax' ||
        lowerProvider === 'kiro' ||
        lowerProvider === 'xai'
      ) {
        // Kiro's token blob is an OAuthTokenBlob superset (source 'kiro-oidc',
        // plus client credentials), so the generic unwrap reads its access
        // token too. Refresh-on-expiry happens in the provider OAuth services;
        // discovery just uses the stored token.
        const blob = parseOAuthTokenBlob(apiKey);
        if (blob?.t) {
          apiKey = blob.t;
          if (lowerProvider === 'minimax' && blob.u) {
            endpointOverride = blob.u;
          }
        }
        // Pasted MiniMax Coding Plan tokens (sk-cp-) have no OAuth blob, so
        // discovery has no resource URL to use. Fall back to the persisted
        // region column so CN tokens discover models against the CN host
        // instead of incorrectly probing api.minimax.io.
        if (lowerProvider === 'minimax' && !endpointOverride && provider.region === 'cn') {
          endpointOverride = `${MINIMAX_BASE_URLS.cn}/anthropic/v1`;
        }
      } else if (lowerProvider === 'copilot' && this.copilotTokenService) {
        try {
          apiKey = await this.copilotTokenService.getCopilotToken(apiKey);
        } catch (error) {
          if (options.requireFreshModels || hasCachedModels) throw error;
          this.logger.warn(
            'Copilot token exchange failed for model discovery — falling back to known models',
          );
          apiKey = '';
        }
      }
    }
    endpointOverride = regionalEndpoint(provider) ?? endpointOverride;
    if (
      provider.provider.toLowerCase() === 'zai' &&
      provider.auth_type === 'subscription' &&
      provider.region === 'cn'
    ) {
      endpointOverride = getZaiCodingPlanBaseUrl('cn');
    }
    if (
      isXiaomiProviderId(provider.provider) &&
      provider.auth_type === 'subscription' &&
      isXiaomiTokenPlanRegion(provider.region)
    ) {
      endpointOverride = getXiaomiTokenPlanBaseUrl(provider.region);
    }

    if (options.forceRefresh && !options.skipModelsDevRefresh) {
      await this.refreshModelsDevCache();
    }

    let raw: DiscoveredModel[];
    const subscriptionRegion =
      lowerProvider === 'minimax' && endpointOverride?.startsWith(MINIMAX_BASE_URLS.cn)
        ? 'cn'
        : provider.region;

    const useCuratedSubscriptionModels =
      provider.auth_type === 'subscription' && (!apiKey || lowerProvider === 'anthropic');

    const fetchOptions: ProviderModelFetchOptions = {
      ...(options.forceRefresh ? { forceRefresh: true } : {}),
      // A failed call then throws, so it can't replace this list with a catalog guess.
      ...(hasCachedModels ? { previousModels: provider.cached_models! } : {}),
    };
    const fetchProviderModels = () =>
      this.fetcher.fetch(
        provider.provider,
        apiKey,
        provider.auth_type,
        endpointOverride,
        fetchOptions,
      );

    const buildModelsDevModels = () => {
      const models = buildModelsDevFallback(this.modelsDevSync, provider.provider, {
        idPrefix: modelsDevModelIdPrefix(provider.provider),
      });
      if (lowerProvider !== 'opencode-go') return models;
      // OpenCode Go is surfaced as a subscription gateway with per-request
      // quota cost from the docs catalog, not token pricing from models.dev.
      return models.map((model) => ({
        ...model,
        inputPricePerToken: 0,
        outputPricePerToken: 0,
      }));
    };

    // Subscription providers without a token use curated fallback. Anthropic
    // subscription discovery is also static so connecting Claude Code does
    // not spend live /models or /messages calls before the first real request.
    if (useCuratedSubscriptionModels) {
      raw = buildSubscriptionFallbackModels(
        provider.provider,
        subscriptionRegion,
        this.subscriptionCatalogModels(provider.provider),
      );
      if (raw.length > 0) {
        this.logger.log(
          `Subscription provider ${provider.provider} — using ${raw.length} curated models`,
        );
      }
    } else if (
      provider.auth_type !== 'subscription' &&
      prefersModelsDevCatalog(provider.provider)
    ) {
      raw = buildModelsDevModels();
      if (raw.length > 0) {
        this.logger.log(`Using ${raw.length} models from models.dev for ${provider.provider}`);
      } else {
        raw = await fetchProviderModels();
      }
    } else {
      raw = await fetchProviderModels();

      // Register confirmed model IDs from native API for future fallback filtering
      if (raw.length > 0 && this.modelRegistry) {
        this.modelRegistry.registerModels(provider.provider, raw);
      }

      // Subscription providers whose `/models` endpoint either does not
      // exist (CodeAssist) or returns more than the subscription tier
      // actually grants must use the curated `knownModels` list — otherwise
      // the routing UI offers models that 404 at chat time.
      if (raw.length === 0 && provider.auth_type === 'subscription') {
        raw = buildSubscriptionFallbackModels(
          provider.provider,
          subscriptionRegion,
          this.subscriptionCatalogModels(provider.provider),
        );
        if (raw.length > 0) {
          this.logger.log(
            `Subscription provider ${provider.provider} — using ${raw.length} curated models`,
          );
        }
      }

      // External catalogs may enrich provider-discovered models, but they must
      // never determine which models a subscription can access.
      if (raw.length === 0 && provider.auth_type !== 'subscription') {
        raw = buildModelsDevModels();
        if (raw.length > 0) {
          this.logger.log(
            `Native API returned 0 models for ${provider.provider} — using ${raw.length} models from models.dev`,
          );
        }
      }
      // If models.dev also had nothing, fall back to OpenRouter filtered by confirmed models.
      // Qwen is excluded because OpenRouter/pricing ids can diverge from DashScope ids.
      if (
        raw.length === 0 &&
        provider.auth_type !== 'subscription' &&
        !isQwenProvider(provider.provider)
      ) {
        const confirmed = this.modelRegistry?.getConfirmedModels(provider.provider) ?? null;
        raw = buildFallbackModels(this.pricingSync, provider.provider, confirmed);
        if (raw.length > 0) {
          this.logger.log(
            `No models.dev data for ${provider.provider} — using ${raw.length} models from OpenRouter`,
          );
        }
      }
    }

    // For subscription providers, supplement live discovery with the explicit
    // curated list so users can always select known supported models.
    if (provider.auth_type === 'subscription') {
      raw = supplementWithKnownModels(
        raw,
        provider.provider,
        subscriptionRegion,
        this.subscriptionCatalogModels(provider.provider),
      );
    }

    // Preserve the full AuthType union (api_key / subscription / local) —
    // narrowing to the two legacy values would drop the 'local' tag that the
    // frontend uses to render the house badge and the Local tab.
    const authType: AuthType = provider.auth_type;
    const enriched = raw.map((model) => ({
      ...this.enrichModel(model, provider.provider),
      authType,
    }));
    const reconciled =
      provider.auth_type === 'subscription'
        ? enriched.map((model) => {
            const current = reconcileCachedSubscriptionContextWindow(model, provider.provider);
            return current === model ? model : this.computeScore(current);
          })
        : enriched;

    // Drop models that cannot hold a text conversation: no text in (speech
    // recognition, video analysis) or no text out (video, image, speech
    // generation). Modalities are the ones enrichment resolved from the
    // provider's own /models response, models.dev, or the curated list; a
    // model no source describes is kept. Tool support is deliberately NOT a
    // criterion: routes are user-chosen, and a tool-less chat model (Groq's
    // allam-2-7b, #2963) still serves requests that send no tools.
    const filtered = reconciled.filter(
      (model) => carriesText(model.inputModalities) && carriesText(model.outputModalities),
    );

    return this.storeModels(provider, filtered, options);
  }

  /** Save a connection's model list. An empty one never replaces a list it already has. */
  private async storeModels(
    provider: TenantProvider,
    models: DiscoveredModel[],
    options: DiscoverModelsOptions,
  ): Promise<DiscoveredModel[]> {
    if (models.length === 0 && options.requireFreshModels) {
      throw new Error('Discovery returned no usable models');
    }

    const previousCachedCount = Array.isArray(provider.cached_models)
      ? provider.cached_models.length
      : 0;

    if (models.length === 0 && previousCachedCount > 0) {
      this.logger.warn(
        `Discovery returned 0 models for ${provider.provider} (tenant ${provider.tenant_id}); kept ${previousCachedCount} cached models`,
      );
      return provider.cached_models ?? [];
    }

    // A model the catalog added, and that was on, stays on once the provider lists it itself.
    const before = provider.model_selection;
    const carried = (this.selectionOf(provider)?.models ?? []).filter(
      (id) => !before!.models.includes(id) && models.some((model) => model.id === id),
    );
    provider.cached_models = models;
    provider.models_fetched_at = new Date().toISOString();
    // Only these columns: the credential may have been refreshed, or the
    // connection disconnected, since this row was read.
    // A choice made while connecting could not say yet what the provider lists.
    const unsettled = before?.known.length === 0;
    // What the catalog adds today is part of what the choice was made from.
    provider.model_selection = settleSelection(
      before && carried.length > 0 ? { ...before, models: [...before.models, ...carried] } : before,
      unsettled ? this.connectionModels(provider).map((model) => model.id) : [],
    );
    await this.providerRepo.update(provider.id, {
      cached_models: provider.cached_models,
      models_fetched_at: provider.models_fetched_at,
      ...((unsettled || carried.length > 0) && { model_selection: provider.model_selection }),
    });
    await this.invalidateProviderAccess(provider);

    this.logger.log(
      `Discovered ${models.length} models for provider ${provider.provider} (tenant ${provider.tenant_id})`,
    );
    return models;
  }

  async discoverAllForAgent(tenantId: string, options: DiscoverModelsOptions = {}): Promise<void> {
    if (options.forceRefresh) {
      await this.refreshModelsDevCache();
    }
    const discoveryOptions = options.forceRefresh
      ? { ...options, skipModelsDevRefresh: true }
      : options;
    const providers = filterProvidersForDeployment(
      await this.providerRepo.find({
        where: { tenant_id: tenantId, is_active: true },
      }),
    );
    await Promise.all(
      providers
        .filter((p) => !p.provider.startsWith('custom:'))
        .map((p) =>
          this.discoverModels(p, discoveryOptions).catch((err) => {
            this.logger.warn(`Discovery failed for ${p.provider}: ${err}`);
          }),
        ),
    );
  }

  /** Read Ollama again, whose models are whatever was pulled. True when its list changed. */
  async refreshLocalLists(tenantId: string): Promise<boolean> {
    const connections = filterProvidersForDeployment(
      await this.providerRepo.find({
        where: { tenant_id: tenantId, is_active: true, auth_type: 'local' },
      }),
    ).filter((p) => !p.provider.startsWith('custom:'));
    const changed = await Promise.all(
      connections.map(async (p) => {
        const before = modelIds(p.cached_models);
        try {
          const options = { forceRefresh: true, skipModelsDevRefresh: true };
          return modelIds(await this.discoverModels(p, options)) !== before;
        } catch (err) {
          // Usually a server that is off: its list stays.
          this.logger.debug(`${p.provider} not read: ${err}`);
          return false;
        }
      }),
    );
    return changed.includes(true);
  }

  private async refreshModelsDevCache(): Promise<void> {
    if (!this.modelsDevSync) return;
    try {
      await this.modelsDevSync.refreshCache();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`models.dev refresh failed during manual model discovery: ${message}`);
    }
  }

  async refreshProvider(
    tenantId: string,
    providerId: string,
    authType?: AuthType,
  ): Promise<{
    ok: boolean;
    model_count: number;
    last_fetched_at: string | null;
    error: string | null;
  }> {
    if (!isProviderAvailableForDeployment(providerId)) {
      return {
        ok: false,
        model_count: 0,
        last_fetched_at: null,
        error: CLOUD_LOCAL_PROVIDER_MESSAGE,
      };
    }
    const where: { tenant_id: string; provider: string; is_active: true; auth_type?: AuthType } = {
      tenant_id: tenantId,
      provider: providerId,
      is_active: true,
    };
    if (authType) where.auth_type = authType;
    // A tenant can connect multiple keys for the same provider/auth type. The
    // picker reads whichever rows are enabled for the agent, so refresh all of
    // them instead of leaving an arbitrary `findOne` row's siblings stale.
    const providers = await this.providerRepo.find({ where });
    if (providers.length === 0) {
      return { ok: false, model_count: 0, last_fetched_at: null, error: 'Provider not found' };
    }

    if (providers[0].provider.startsWith('custom:')) {
      // A custom provider's models live on its custom_providers row, entered by
      // hand. The connection row's discovery cache is never filled, so report
      // the real list rather than a 0 that reads like a wiped catalog.
      const custom = await this.customProviderRepo.findOne({
        where: { id: providers[0].provider.slice('custom:'.length), tenant_id: tenantId },
      });
      const modelCount = Array.isArray(custom?.models) ? custom.models.length : 0;
      const previousFetchedAt = providers
        .map((provider) => provider.models_fetched_at)
        .filter((value): value is string => value !== null)
        .sort()
        .pop();
      return {
        ok: false,
        model_count: modelCount,
        last_fetched_at: previousFetchedAt ?? null,
        error:
          'New models of a custom provider are added by themselves. Edit it to change its list.',
      };
    }

    await this.refreshModelsDevCache();
    const results = await Promise.all(
      providers.map(async (provider) => {
        const previousCount = Array.isArray(provider.cached_models)
          ? provider.cached_models.length
          : 0;
        const previousFetchedAt = provider.models_fetched_at;
        try {
          const models = await this.discoverModels(provider, {
            forceRefresh: true,
            skipModelsDevRefresh: true,
          });
          return {
            ok: models.length > 0,
            modelCount: models.length,
            lastFetchedAt: provider.models_fetched_at,
            error: models.length === 0 ? 'Provider returned no models' : null,
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Per-provider refresh failed for ${provider.provider} (tenant ${tenantId}): ${message}`,
          );
          return {
            ok: false,
            modelCount: previousCount,
            lastFetchedAt: previousFetchedAt,
            error: message,
          };
        }
      }),
    );

    const failed = results.find((result) => !result.ok);
    const lastFetchedAt = results
      .map((result) => result.lastFetchedAt)
      .filter((value): value is string => value !== null)
      .sort()
      .pop();
    return {
      ok: failed === undefined,
      model_count: Math.max(...results.map((result) => result.modelCount)),
      last_fetched_at: lastFetchedAt ?? null,
      error: failed?.error ?? null,
    };
  }

  /** The only models a key may use; null when it may use every active one. */
  async getAllowedModels(tenantId: string, agentId: string): Promise<AllowedModel[] | null> {
    const cached = this.limitCache.get(agentId);
    if (cached && cached.expiresAt > Date.now()) return cached.data;
    const agent = await this.agentRepo?.findOne({
      where: { id: agentId, tenant_id: tenantId },
      select: { id: true, allowed_models: true },
    });
    const data = agent?.allowed_models ?? null;
    const now = Date.now();
    for (const [key, entry] of this.limitCache) {
      if (entry.expiresAt <= now) this.limitCache.delete(key);
    }
    this.limitCache.set(agentId, { tenantId, data, expiresAt: now + MODELS_CACHE_TTL_MS });
    return data;
  }

  /**
   * Every model the connections of an agent serve, the ones it may not use
   * included. Only to tell a model that is off from one that does not exist.
   */
  async listServedModels(tenantId: string, agentId: string): Promise<DiscoveredModel[]> {
    return this.fetchModelsForAgent(tenantId, agentId, { unrestricted: true });
  }

  /**
   * Cached view of the models an agent can use (2-minute TTL): the ones the
   * account turned off, and the ones outside the limit of the key, are left
   * out. Returns the
   * cached list when warm, otherwise runs the full DB-backed assembly and
   * caches the result. Invalidated on any provider mutation (see invalidate()).
   */
  async getModelsForAgent(tenantId: string, agentId?: string): Promise<DiscoveredModel[]> {
    if (!agentId) return this.fetchModelsForAgent(tenantId);

    const cached = this.modelsCache.get(agentId);
    const catalogVersion = this.modelCatalog?.version() ?? null;
    if (cached && cached.expiresAt > Date.now() && cached.catalogVersion === catalogVersion) {
      return cached.data;
    }
    if (cached) this.modelsCache.delete(agentId);

    const models = await this.fetchModelsForAgent(tenantId, agentId);
    const now = Date.now();
    // Sweep expired entries on populate so the cache can't grow unbounded as
    // agents come and go (entries are otherwise only dropped on miss/invalidate).
    for (const [key, entry] of this.modelsCache) {
      if (entry.expiresAt <= now) this.modelsCache.delete(key);
    }
    this.modelsCache.set(agentId, {
      tenantId,
      data: models,
      expiresAt: now + MODELS_CACHE_TTL_MS,
      catalogVersion,
    });
    return models;
  }

  /**
   * Drop the cached model list for an agent. Called whenever the agent's
   * provider set or cached_models change so callers never see a stale list.
   */
  invalidate(agentId: string): void {
    this.modelsCache.delete(agentId);
    this.limitCache.delete(agentId);
  }

  /**
   * Drop the cached model list of every agent in a tenant. Custom providers
   * are tenant-global, so their alias, name or model-list edits change what
   * every agent publishes at once (bridged from RoutingCacheService).
   */
  invalidateTenant(tenantId: string): void {
    for (const cache of [this.modelsCache, this.limitCache]) {
      for (const [agentId, entry] of cache) {
        if (entry.tenantId === tenantId) cache.delete(agentId);
      }
    }
  }

  private async invalidateProviderAccess(provider: TenantProvider): Promise<void> {
    if (provider.agent_id) this.invalidate(provider.agent_id);
    if (!this.enabledProviderRepo) return;

    const rows = await this.enabledProviderRepo.find({
      where: { tenant_provider_id: provider.id },
    });
    for (const row of rows) {
      this.invalidate(row.agent_id);
    }
  }

  private async fetchModelsForAgent(
    tenantId: string,
    agentId?: string,
    { unrestricted = false } = {},
  ): Promise<DiscoveredModel[]> {
    const limit = agentId && !unrestricted ? await this.getAllowedModels(tenantId, agentId) : null;
    const isSelected = (connection: TenantProvider | undefined, model: DiscoveredModel) =>
      unrestricted || isModelSelected(connection && this.selectionOf(connection), model.id);
    const allProviders = filterProvidersForDeployment(
      await this.providerRepo.find({
        where: { tenant_id: tenantId, is_active: true },
      }),
    );
    const providers = await this.filterProvidersForAgent(allProviders, agentId);

    const customProviders = await this.customProviderRepo.find({
      where: { tenant_id: tenantId, removed_at: IsNull() },
    });
    const models: DiscoveredModel[] = [];
    const seen = new Set<string>();
    const push = (model: DiscoveredModel) => {
      if (!isRouteInLimit(limit, { ...model, model: model.id })) return;
      // Deduplicate by the routable tuple, not just model ID. Multiple
      // providers can expose the same native model name, and the picker must
      // keep each provider-specific route selectable.
      const key = `${model.provider.toLowerCase()}::${model.authType}::${model.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      models.push(model);
    };

    for (const provider of providers) {
      if (isCustomConnection(provider)) continue;
      this.connectionModels(provider)
        .filter((model) => isSelected(provider, model))
        .forEach(push);
    }

    // With an agent context, only custom providers attached through their
    // backing tenant_provider row are visible. Tenant-wide lookups keep all custom
    // providers for global provider pages and background refreshes.
    const customConnections = new Map(
      providers.filter(isCustomConnection).map((p) => [p.provider, p]),
    );
    for (const custom of customProviders) {
      const connection = customConnections.get(customProviderKey(custom.id));
      if (agentId && !connection) continue;
      customProviderModels(custom, connection?.auth_type ?? 'api_key')
        .filter((model) => isSelected(connection, model))
        .forEach(push);
    }

    return models;
  }

  /**
   * The chat models of a connection to a known provider: the ones its last
   * refresh stored, named by the model catalog where the provider gave an id
   * only, then the ones the catalog adds (see catalogAdditions). The routes of
   * a key and the Models page both read it, so they never disagree on what a
   * connection serves.
   */
  connectionModels(p: TenantProvider): DiscoveredModel[] {
    const rawCached = Array.isArray(p.cached_models) ? p.cached_models : [];
    const providerAuthType: AuthType = p.auth_type;
    const filterKey = nonChatFilterKey(p.provider, providerAuthType);
    const cached = filterNonChatModels(rawCached, filterKey);
    const entries = this.modelCatalog?.modelsFor(p.provider, p.auth_type) ?? [];
    const models: DiscoveredModel[] = [];
    const seen = new Set<string>();
    for (const cachedModel of withCatalogNames(cached, entries)) {
      const m =
        providerAuthType === 'subscription'
          ? reconcileCachedSubscriptionContextWindow(cachedModel, p.provider)
          : cachedModel;
      const effectiveAuthType = m.authType ?? providerAuthType;
      const key = `${effectiveAuthType}::${m.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      models.push({
        ...m,
        provider: p.provider,
        authType: effectiveAuthType,
        ...(retiredFromPlan(entries, effectiveAuthType, m.id) && { retired: true as const }),
      });
    }
    for (const extra of filterNonChatModels(this.catalogAdditionsFor(p, cached), filterKey)) {
      const key = `${providerAuthType}::${extra.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      models.push(extra);
    }
    return models;
  }

  /**
   * The models the account uses on a connection: its choice, and what the
   * catalog added since (see withCatalogModels). Every reader of a choice goes
   * through here, so the routes, the Models page and the limits of keys agree.
   */
  selectionOf(p: TenantProvider): ModelSelection | null {
    if (!p.model_selection || isCustomConnection(p)) return p.model_selection ?? null;
    return withCatalogModels(
      p.model_selection,
      this.connectionModels(p)
        .filter((model) => model.fromCatalog)
        .map((model) => model.id),
    );
  }

  /**
   * The models of each active connection of the tenant, with the connection
   * that serves them. The agent-facing list above drops that link, because two
   * connections of one provider publish the same routable model.
   */
  async listConnectionModels(
    tenantId: string,
  ): Promise<Array<{ connection: TenantProvider; models: DiscoveredModel[] }>> {
    const [rows, customProviders] = await Promise.all([
      this.providerRepo.find({
        where: { tenant_id: tenantId, is_active: true },
        order: { priority: 'ASC', id: 'ASC' },
      }),
      this.customProviderRepo.find({ where: { tenant_id: tenantId } }),
    ]);
    const customByKey = new Map(customProviders.map((cp) => [customProviderKey(cp.id), cp]));
    return filterProvidersForDeployment(rows).map((connection) => {
      const custom = customByKey.get(connection.provider);
      return {
        connection,
        models: custom
          ? customProviderModels(custom, connection.auth_type)
          : this.connectionModels(connection),
      };
    });
  }

  /**
   * Models Manifest's catalog lists for this connection that its stored list
   * lacks (see catalogAdditions). Read-time only: nothing is written back, so
   * a catalog correction reaches every tenant on the next read.
   */
  private catalogAdditionsFor(
    p: TenantProvider,
    cached: readonly DiscoveredModel[],
  ): DiscoveredModel[] {
    if (!this.modelCatalog) return [];
    const lower = p.provider.toLowerCase();
    return catalogAdditions(this.modelCatalog.modelsFor(p.provider, p.auth_type), {
      provider: p.provider,
      authType: p.auth_type,
      listedIds: cached.map((m) => m.id),
      listedAt: p.models_fetched_at,
      blocked: PROVIDER_BLOCKLIST[p.auth_type === 'subscription' ? `${lower}-subscription` : lower],
    });
  }

  /**
   * True when Manifest's catalog says the provider still serves this model on
   * this kind of connection. A route keeps working on that word when the
   * connection's list does not have the model: it may have come from the
   * catalog, which stops offering a model as soon as it is deprecated.
   */
  catalogStillServes(provider: string, authType: AuthType, model: string): boolean {
    const key = provider.toLowerCase();
    if (PROVIDER_BLOCKLIST[authType === 'subscription' ? `${key}-subscription` : key]?.has(model)) {
      return false;
    }
    const entries = this.modelCatalog?.modelsFor(provider, authType) ?? [];
    return stillServed(entries, provider, authType, model);
  }

  private async filterProvidersForAgent(
    providers: TenantProvider[],
    agentId?: string,
  ): Promise<TenantProvider[]> {
    if (!agentId || !this.enabledProviderRepo) return providers;
    const rows = await this.enabledProviderRepo.find({ where: { agent_id: agentId } });
    if (rows.length === 0) return [];
    const enabledIds = new Set(rows.map((r) => r.tenant_provider_id));
    return providers.filter((p) => enabledIds.has(p.id));
  }

  async getModelForAgent(
    tenantId: string,
    modelName: string,
    agentId?: string,
  ): Promise<DiscoveredModel | undefined> {
    const all = await this.getModelsForAgent(tenantId, agentId);
    const matches = ownModelsFirst(all.filter((m) => m.id === modelName));
    // Provider-less lookups are legacy fallbacks. Once multiple providers can
    // expose the same model ID, only a single matching route is safe to infer.
    return matches.length === 1 ? matches[0] : undefined;
  }

  /**
   * Modality authority: the provider's own /models response, then models.dev,
   * then the curated list. Capability lists are positive facts and merge from
   * every source.
   */
  private enrichModel(model: DiscoveredModel, providerId: string): DiscoveredModel {
    const known = lookupKnownModalities(providerId, model.id);
    if (!known) return this.enrichFromCatalogs(model, providerId);
    const enriched = this.enrichFromCatalogs(
      { ...model, capabilities: mergeModelCapabilities(model.capabilities, known.capabilities) },
      providerId,
    );
    return {
      ...enriched,
      inputModalities: enriched.inputModalities ?? known.input,
      outputModalities: enriched.outputModalities ?? known.output,
    };
  }

  private enrichFromCatalogs(model: DiscoveredModel, providerId: string): DiscoveredModel {
    // Skip pricing enrichment when both prices are already set (price=0 for free/subscription)
    // but still apply capability flags from models.dev for better scoring
    if (
      model.inputPricePerToken !== null &&
      model.inputPricePerToken >= 0 &&
      model.outputPricePerToken !== null &&
      model.outputPricePerToken >= 0
    ) {
      return this.computeScore(this.applyCapabilities(model, providerId));
    }

    // Priority 1: hardcoded known prices — hand-curated, per-provider intent.
    // These have to win over models.dev / OpenRouter because the same model id
    // (e.g. `qwen/qwen3-32b`) can exist on multiple inference providers at
    // different prices, and a connection's pricing must reflect THAT
    // connection's provider, not the cheapest place the model id happens to
    // appear in upstream catalogs. For models we don't curate (the vast
    // majority), this is a no-op and we fall through to models.dev / OR.
    //
    // Even when known-prices wins on pricing we still consult models.dev for
    // capability flags (reasoning / tool-call) — those drive tier auto-
    // assignment quality scoring and shouldn't be lost just because we
    // overrode the price. Mirrors the price-already-set branch above.
    const { metadata, entry: metadataEntry } = resolveMetadataEntry(
      providerId,
      model.id,
      (lookupProvider, lookupModel) =>
        this.modelsDevSync?.lookupModel(lookupProvider, lookupModel) ?? null,
    );
    const metadataProvider = metadata.provider ?? providerId;
    const metadataModel = metadata.model;
    const isBedrock = providerId.toLowerCase() === 'bedrock';
    const modelWithMetadataName =
      metadataEntry?.name && metadataEntry.name !== model.id
        ? { ...model, displayName: metadataEntry.name }
        : model;
    const pricingProvider = isBedrock ? providerId : metadataProvider;
    const pricingModel = isBedrock ? model.id : metadataModel;
    const known = lookupKnownPrice(pricingModel) ?? lookupKnownPrice(model.id);
    if (known) {
      return this.computeScore(
        this.applyCapabilities(
          {
            ...modelWithMetadataName,
            inputPricePerToken: known.input,
            outputPricePerToken: known.output,
          },
          providerId,
        ),
      );
    }

    // Priority 2: models.dev — uses native provider IDs. Bedrock pricing must
    // come from a Bedrock/AWS entry keyed by the AWS model ID; underlying
    // vendor metadata may still provide the display name/capabilities.
    if (this.modelsDevSync) {
      const mdEntry =
        pricingProvider === metadataProvider && pricingModel === metadataModel
          ? metadataEntry
          : this.modelsDevSync.lookupModel(pricingProvider, pricingModel);
      if (mdEntry && mdEntry.inputPricePerToken !== null) {
        const capabilityEntry = metadataEntry ?? mdEntry;
        return this.computeScore({
          ...modelWithMetadataName,
          inputPricePerToken: mdEntry.inputPricePerToken,
          outputPricePerToken: mdEntry.outputPricePerToken,
          contextWindow:
            mdEntry.contextWindow ?? capabilityEntry.contextWindow ?? model.contextWindow,
          displayName: capabilityEntry.name || mdEntry.name || modelWithMetadataName.displayName,
          capabilityReasoning: capabilityEntry.reasoning ?? model.capabilityReasoning,
          capabilityCode: capabilityEntry.toolCall ?? model.capabilityCode,
          ...providerModalitiesFirst(model, capabilityEntry),
          capabilities: mergeModelCapabilities(
            model.capabilities,
            capabilityEntry.capabilities,
            modelSupportsStreaming(metadataProvider, metadataModel) ? ['stream'] : undefined,
          ),
        });
      }
    }

    // Priority 3: OpenRouter cache — broader coverage, needs prefix + variant matching
    let priced = modelWithMetadataName;
    if (this.pricingSync && !isBedrock) {
      const orPrefix = findOpenRouterPrefix(metadataProvider);
      const orPricing = orPrefix
        ? lookupWithVariants(this.pricingSync, orPrefix, metadataModel)
        : null;
      const pricing = orPricing ?? this.pricingSync.lookupPricing(model.id);
      if (pricing) {
        priced = {
          ...modelWithMetadataName,
          inputPricePerToken: pricing.input,
          outputPricePerToken: pricing.output,
          contextWindow: pricing.contextWindow ?? modelWithMetadataName.contextWindow,
          displayName: pricing.displayName || modelWithMetadataName.displayName,
        };
      }
    }

    // Capabilities are independent of which catalog priced the model: a miss on
    // every pricing source still leaves modalities and capability flags to
    // apply. Providers whose own /models endpoint publishes no modality data
    // (Kilo, Pioneer, Cline Pass, Xiaomi) reach models.dev only here.
    return this.computeScore(this.applyCapabilities(priced, providerId));
  }

  /** Merge capability flags from models.dev without touching pricing or display name. */
  private applyCapabilities(model: DiscoveredModel, providerId: string): DiscoveredModel {
    if (!this.modelsDevSync) return model;
    const { metadata, entry: mdEntry } = resolveMetadataEntry(
      providerId,
      model.id,
      (lookupProvider, lookupModel) =>
        this.modelsDevSync!.lookupModelCapabilities(lookupProvider, lookupModel),
    );
    const metadataProvider = metadata.provider ?? providerId;
    if (!mdEntry) return model;
    return {
      ...model,
      capabilityReasoning: mdEntry.reasoning ?? model.capabilityReasoning,
      capabilityCode: mdEntry.toolCall ?? model.capabilityCode,
      ...providerModalitiesFirst(model, mdEntry),
      capabilities: mergeModelCapabilities(
        model.capabilities,
        mdEntry.capabilities,
        modelSupportsStreaming(metadataProvider, metadata.model) ? ['stream'] : undefined,
      ),
    };
  }

  private computeScore(model: DiscoveredModel): DiscoveredModel {
    const score = computeQualityScore({
      model_name: model.id,
      input_price_per_token: model.inputPricePerToken,
      output_price_per_token: model.outputPricePerToken,
      capability_reasoning: model.capabilityReasoning,
      capability_code: model.capabilityCode,
      context_window: model.contextWindow,
    });
    return { ...model, qualityScore: score };
  }
}

/** Unknown modalities (no list) count as text so the model is kept. */
function carriesText(modalities: readonly ModelModality[] | undefined): boolean {
  return !modalities || modalities.includes('text');
}

/** Modalities the provider stated win; models.dev only fills the gaps. */
function providerModalitiesFirst(
  model: DiscoveredModel,
  entry: Pick<ModelsDevModelEntry, 'inputModalities' | 'outputModalities'>,
): Pick<DiscoveredModel, 'inputModalities' | 'outputModalities'> {
  const inputModalities = model.inputModalities ?? entry.inputModalities;
  const outputModalities = model.outputModalities ?? entry.outputModalities;
  return {
    ...(inputModalities ? { inputModalities } : {}),
    ...(outputModalities ? { outputModalities } : {}),
  };
}
