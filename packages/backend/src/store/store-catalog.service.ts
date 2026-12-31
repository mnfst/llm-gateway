import { Injectable } from '@nestjs/common';
import {
  getSubscriptionKnownModels,
  isModelSelected,
  SHARED_PROVIDER_BY_ID,
  SUBSCRIPTION_ONLY_PROVIDERS,
  type AuthType,
  type ModelItem,
  type ModelSelection,
} from 'manifest-shared';
import { ModelsDevSyncService } from '../database/models-dev-sync.service';
import { PricingSyncService } from '../database/pricing-sync.service';
import type { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import type { DiscoveredModel } from '../model-discovery/model-fetcher';
import { PROVIDER_BLOCKLIST } from '../model-discovery/provider-model-fetcher.service';
import { catalogAdditions } from '../model-catalog/catalog-model-additions';
import { ModelCatalogService } from '../model-catalog/model-catalog.service';
import { ProviderCatalogService } from '../model-catalog/provider-catalog.service';
import { ProviderParamSpecService } from '../routing/routing-core/provider-param-spec.service';
import type { SubscriptionCatalogModel } from '../routing/routing-core/modelparams-model-listing';
import { openAiModelId } from '../routing/routing-core/public-model-id';
import { StoreCatalogBuilder, type CatalogEntry } from './store-catalog';

/** Providers whose published ids start with their own name, unlike in models.dev. */
const PREFIXED_IDS = new Set(['opencode-go', 'opencode-zen']);

/**
 * The store: every model Manifest can serve, one item per model whoever serves
 * it, and which ones the account uses. The dashboard, the CLI and the MCP
 * server read it here.
 *
 * Manifest's model catalog alone says which providers are in it, and gives
 * their models. The lists this gateway carries (models.dev, OpenRouter, the
 * plans) only stand in for a connection the catalog gives no model for: one
 * whose list depends on a region, or any of them while no catalog is loaded.
 */
@Injectable()
export class StoreCatalogService {
  constructor(
    private readonly modelsDev: ModelsDevSyncService,
    private readonly pricing: PricingSyncService,
    private readonly paramSpecs: ProviderParamSpecService,
    private readonly discovery: ModelDiscoveryService,
    private readonly catalog: ModelCatalogService,
    private readonly providerCatalog: ProviderCatalogService,
  ) {}

  /** The catalogue anyone can read. Holds nothing about an account. */
  listPublicModels(): ModelItem[] {
    const builder = new StoreCatalogBuilder();
    for (const entry of this.catalogEntries()) builder.add(entry);
    return builder.build();
  }

  /**
   * The catalogue as one account sees it. Once a provider is connected, its own
   * list replaces the public one for that provider: it says what this account
   * can really call.
   */
  async listModels(tenantId: string | null): Promise<ModelItem[]> {
    if (!tenantId) return this.listPublicModels();
    const connections = await this.discovery.listConnectionModels(tenantId);
    const listed = new Set(
      connections
        .filter(({ models }) => models.length > 0)
        .map(({ connection }) => sellerKey(connection.provider, connection.auth_type)),
    );
    const builder = new StoreCatalogBuilder();
    for (const entry of this.catalogEntries()) {
      builder.add(entry, { offer: !listed.has(sellerKey(entry.provider, entry.authType)) });
    }
    for (const { connection, models } of connections) {
      const name = this.providerName(connection.provider);
      const selection = this.discovery.selectionOf(connection);
      for (const model of models) {
        builder.add(connectionEntry(connection, model, name, selection));
      }
    }
    return builder.build();
  }

  async findModel(tenantId: string | null, id: string): Promise<ModelItem | null> {
    const models = await this.listModels(tenantId);
    return models.find((model) => model.id === id) ?? null;
  }

  /**
   * What the catalog offers to someone who has no connection yet: its
   * providers, in its order, with the models of each way of connecting them.
   */
  private catalogEntries(): CatalogEntry[] {
    const entries: CatalogEntry[] = [];
    for (const provider of this.providerCatalog.list().providers) {
      for (const { authType, closed } of provider.connections) {
        // A local server serves what was pulled on it, and a closed connection
        // takes no new account: neither is something to get.
        if (authType === 'local' || closed) continue;
        const listed = this.catalogModels(provider.id, provider.name, authType);
        entries.push(
          ...(listed.length > 0
            ? listed
            : this.builtInEntries(provider.id, provider.name, authType)),
        );
      }
    }
    return entries;
  }

  /** The models a new connection would get from the catalog, by the same rules (catalogAdditions). */
  private catalogModels(
    provider: string,
    providerName: string,
    authType: AuthType,
  ): CatalogEntry[] {
    const blocked =
      PROVIDER_BLOCKLIST[authType === 'subscription' ? `${provider}-subscription` : provider];
    const models = catalogAdditions(this.catalog.modelsFor(provider, authType), {
      provider,
      authType,
      listedIds: [],
      blocked,
    });
    return models.map((model) => ({
      provider,
      providerName,
      authType,
      model: model.id,
      name: model.displayName,
      // A plan has no price per token, and a context window nobody published is not a fact.
      ...(authType !== 'subscription' && {
        inputPricePerToken: model.inputPricePerToken,
        outputPricePerToken: model.outputPricePerToken,
      }),
      contextWindow: model.contextWindowSource ? model.contextWindow : null,
      reasoning: model.capabilityReasoning,
      capabilities: model.capabilities,
      inputModalities: model.inputModalities,
      outputModalities: model.outputModalities,
    }));
  }

  /** The lists this gateway carries, for a connection the catalog gives no model for. */
  private builtInEntries(
    provider: string,
    providerName: string,
    authType: AuthType,
  ): CatalogEntry[] {
    const planOnly = SUBSCRIPTION_ONLY_PROVIDERS.has(provider);
    if (authType === 'subscription') {
      return [
        ...(planOnly ? this.modelsDevEntries(provider, providerName) : []),
        ...this.subscriptionEntries(provider, providerName),
      ];
    }
    if (planOnly) return [];
    return provider === 'openrouter'
      ? this.openRouterEntries(providerName)
      : this.modelsDevEntries(provider, providerName);
  }

  /** A provider's name: the catalog's, else the one this gateway knows, else its id. */
  private providerName(provider: string): string {
    return (
      this.catalog.provider(provider)?.name ??
      SHARED_PROVIDER_BY_ID.get(provider)?.displayName ??
      provider
    );
  }

  private modelsDevEntries(provider: string, providerName: string): CatalogEntry[] {
    const prefix = PREFIXED_IDS.has(provider) ? `${provider}/` : '';
    return this.modelsDev.getModelsForProvider(provider).map((model) => ({
      provider,
      providerName,
      authType: SUBSCRIPTION_ONLY_PROVIDERS.has(provider) ? 'subscription' : 'api_key',
      model: provider === 'copilot' ? `copilot/${model.id}` : `${prefix}${model.id}`,
      name: model.name,
      inputPricePerToken: model.inputPricePerToken,
      outputPricePerToken: model.outputPricePerToken,
      contextWindow: model.contextWindow,
      reasoning: model.reasoning,
      capabilities: model.capabilities,
      inputModalities: model.inputModalities,
      outputModalities: model.outputModalities,
    }));
  }

  private openRouterEntries(providerName: string): CatalogEntry[] {
    return [...this.pricing.getAll()].map(([model, price]) => {
      const facts = this.modelsDev.lookupModelCapabilities('openrouter', model);
      return {
        provider: 'openrouter',
        providerName,
        authType: 'api_key',
        model,
        name: price.displayName,
        inputPricePerToken: price.input,
        outputPricePerToken: price.output,
        contextWindow: price.contextWindow,
        reasoning: facts?.reasoning,
        capabilities: facts?.capabilities,
        inputModalities: facts?.inputModalities,
        outputModalities: facts?.outputModalities,
      };
    });
  }

  private subscriptionEntries(provider: string, providerName: string): CatalogEntry[] {
    const models: SubscriptionCatalogModel[] = [
      ...this.paramSpecs.listSubscriptionModels(provider),
      ...(getSubscriptionKnownModels(provider) ?? []).map((id) => ({ id })),
    ];
    return models.map(({ id, ...facts }) => ({
      provider,
      providerName,
      authType: 'subscription',
      model: id,
      ...facts,
    }));
  }
}

function sellerKey(provider: string, authType: string): string {
  return `${provider.toLowerCase()}::${authType}`;
}

function connectionEntry(
  connection: TenantProvider,
  model: DiscoveredModel,
  providerName: string,
  selection: ModelSelection | null,
): CatalogEntry {
  return {
    provider: connection.provider,
    providerName: model.providerName ?? providerName,
    // The connection's own type: it is the one a route to it carries.
    authType: connection.auth_type,
    model: model.id,
    requestModel: openAiModelId({
      ...model,
      provider: connection.provider,
      authType: connection.auth_type,
    }),
    name: model.displayName,
    inputPricePerToken: model.inputPricePerToken,
    outputPricePerToken: model.outputPricePerToken,
    contextWindow: model.contextWindow,
    reasoning: model.capabilityReasoning,
    capabilities: model.capabilities,
    inputModalities: model.inputModalities,
    outputModalities: model.outputModalities,
    connection: {
      id: connection.id,
      label: connection.label,
      active: isModelSelected(selection, model.id),
    },
  };
}
