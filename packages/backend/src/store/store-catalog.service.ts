import { Injectable } from '@nestjs/common';
import {
  getSubscriptionKnownModels,
  isModelSelected,
  SHARED_PROVIDER_BY_ID,
  SHARED_PROVIDERS,
  SUBSCRIPTION_ONLY_PROVIDERS,
  type ModelItem,
} from 'manifest-shared';
import { isProviderAvailableForDeployment } from '../common/utils/provider-availability';
import { ModelsDevSyncService } from '../database/models-dev-sync.service';
import { PricingSyncService } from '../database/pricing-sync.service';
import type { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import type { DiscoveredModel } from '../model-discovery/model-fetcher';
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
 */
@Injectable()
export class StoreCatalogService {
  constructor(
    private readonly modelsDev: ModelsDevSyncService,
    private readonly pricing: PricingSyncService,
    private readonly paramSpecs: ProviderParamSpecService,
    private readonly discovery: ModelDiscoveryService,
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
      for (const model of models) builder.add(connectionEntry(connection, model));
    }
    return builder.build();
  }

  async findModel(tenantId: string | null, id: string): Promise<ModelItem | null> {
    const models = await this.listModels(tenantId);
    return models.find((model) => model.id === id) ?? null;
  }

  private catalogEntries(): CatalogEntry[] {
    const entries: CatalogEntry[] = [];
    for (const provider of SHARED_PROVIDERS) {
      if (provider.localOnly || !isProviderAvailableForDeployment(provider.id)) continue;
      if (provider.id === 'openrouter') entries.push(...this.openRouterEntries());
      else entries.push(...this.modelsDevEntries(provider.id, provider.displayName));
      entries.push(...this.subscriptionEntries(provider.id, provider.displayName));
    }
    return entries;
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

  private openRouterEntries(): CatalogEntry[] {
    return [...this.pricing.getAll()].map(([model, price]) => {
      const facts = this.modelsDev.lookupModelCapabilities('openrouter', model);
      return {
        provider: 'openrouter',
        providerName: 'OpenRouter',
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

function connectionEntry(connection: TenantProvider, model: DiscoveredModel): CatalogEntry {
  return {
    provider: connection.provider,
    providerName:
      model.providerName ??
      SHARED_PROVIDER_BY_ID.get(connection.provider)?.displayName ??
      connection.provider,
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
      active: isModelSelected(connection.model_selection, model.id),
    },
  };
}
