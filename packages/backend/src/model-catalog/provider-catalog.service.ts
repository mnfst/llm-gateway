import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthType } from 'manifest-shared';
import type { CustomProvider, CustomProviderModel } from '../entities/custom-provider.entity';
import { CustomProviderService } from '../routing/custom-provider/custom-provider.service';
import { answersInText } from './catalog-model-additions';
import { BUNDLED_CATALOG_PROVIDERS } from './catalog-provider-seed.gen';
import { ModelCatalogService } from './model-catalog.service';
import { parseModelCatalog } from './model-catalog.parser';
import type { CatalogModelEntry, CatalogProviderEntry } from './model-catalog.types';
import { offeredProviders, type OfferedProvider } from './provider-offer';

export interface ProviderCatalogResponse {
  /** `catalog` when read live, `bundled` when the copy shipped with this release is used. */
  source: 'catalog' | 'bundled';
  version: number;
  providers: OfferedProvider[];
}

let bundled: readonly CatalogProviderEntry[] | null = null;

/** The provider list shipped with this release, parsed once. */
export function bundledProviders(): readonly CatalogProviderEntry[] {
  bundled ??= [
    ...parseModelCatalog({
      schema_version: 1,
      ...BUNDLED_CATALOG_PROVIDERS,
      models: [],
    }).providers.values(),
  ];
  return bundled;
}

/** One catalog model as a custom provider model row (prices per million tokens). */
export function toCustomProviderModel(m: CatalogModelEntry): CustomProviderModel {
  // Rounded: 0.0000006 * 1,000,000 is 0.6 with a tail of nines in floating point.
  const perMillion = (v: number | null) =>
    v === null ? undefined : Number((v * 1_000_000).toPrecision(12));
  return {
    model_name: m.wireId ?? m.id,
    ...(m.inputPricePerToken !== null && {
      input_price_per_million_tokens: perMillion(m.inputPricePerToken),
    }),
    ...(m.outputPricePerToken !== null && {
      output_price_per_million_tokens: perMillion(m.outputPricePerToken),
    }),
    ...(m.contextWindow !== null && { context_window: m.contextWindow }),
  };
}

/** `name`, or `name 2`, `name 3`… when it is taken. Names are unique whatever their case. */
function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let free = name;
  for (let n = 2; used.has(free.toLowerCase()); n++) free = `${name} ${n}`;
  return free;
}

/** The catalog models a linked custom provider offers: every chat model that is not retired. */
export function catalogCustomModels(entries: readonly CatalogModelEntry[]): CustomProviderModel[] {
  return entries
    .filter((m) => m.status !== 'retired' && answersInText(m))
    .map(toCustomProviderModel);
}

/**
 * What the dashboard's provider grids offer, and how a compatible provider
 * (one the gateway has no code for) is connected: as a custom provider
 * pointed at the catalog's base URL and linked to the catalog, so its model
 * list keeps following the catalog.
 */
@Injectable()
export class ProviderCatalogService {
  constructor(
    private readonly catalog: ModelCatalogService,
    private readonly customProviders: CustomProviderService,
  ) {}

  list(): ProviderCatalogResponse {
    const live = this.catalog.providers();
    const providers = live ?? bundledProviders();
    const hasModels = (id: string, authType: AuthType) =>
      live !== null && this.catalog.modelsFor(id, authType).length > 0;
    return {
      source: live ? 'catalog' : 'bundled',
      version: live ? (this.catalog.version() ?? 0) : BUNDLED_CATALOG_PROVIDERS.version,
      providers: offeredProviders(providers, hasModels),
    };
  }

  async connect(
    tenantId: string,
    userId: string | null,
    providerId: string,
    apiKey: string,
  ): Promise<CustomProvider> {
    const entry = (this.catalog.providers() ?? bundledProviders()).find((p) => p.id === providerId);
    const offered = this.list().providers.find((p) => p.id === providerId);
    const conn = offered?.connections.find((c) => c.authType === 'api_key');
    const baseUrl = entry?.connections.find((c) => c.authType === 'api_key')?.baseUrl;
    if (conn?.connect === 'builtin') {
      throw new BadRequestException('This provider connects through its own setup');
    }
    if (!entry || !conn || !baseUrl) throw new NotFoundException('This provider is not offered');
    const saved = await this.customProviders.list(tenantId);
    if (saved.some((cp) => cp.catalog_provider_id === entry.id)) {
      throw new ConflictException(`${entry.name} is already connected`);
    }
    // Someone may have added this provider by hand before the catalog had it.
    const aliasTaken = saved.some((cp) => cp.alias?.toLowerCase() === entry.id);
    return this.customProviders.create(
      tenantId,
      {
        name: freeName(
          entry.name,
          saved.map((cp) => cp.name),
        ),
        ...(aliasTaken ? {} : { alias: entry.id }),
        base_url: baseUrl,
        api_kind: conn.apiSurface === 'anthropic-messages' ? 'anthropic' : 'openai',
        models: catalogCustomModels(this.catalog.modelsFor(entry.id, 'api_key')),
        apiKey,
      },
      userId,
      { catalogProviderId: entry.id },
    );
  }
}
