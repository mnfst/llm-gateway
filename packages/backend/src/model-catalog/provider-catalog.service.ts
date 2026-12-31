import { Injectable } from '@nestjs/common';
import type { AuthType } from 'manifest-shared';
import { bundledProviders } from './bundled-providers';
import { BUNDLED_CATALOG_PROVIDERS } from './catalog-provider-seed.gen';
import { ModelCatalogService } from './model-catalog.service';
import { offeredProviders, type OfferedProvider } from './provider-offer';

export interface ProviderCatalogResponse {
  /** `catalog` when read live, `bundled` when the copy shipped with this release is used. */
  source: 'catalog' | 'bundled';
  version: number;
  providers: OfferedProvider[];
}

/** What the dashboard's provider grids, the CLI and the MCP tools offer to connect. */
@Injectable()
export class ProviderCatalogService {
  constructor(private readonly catalog: ModelCatalogService) {}

  list(): ProviderCatalogResponse {
    const live = this.catalog.providers();
    const hasModels = (id: string, authType: AuthType) =>
      live !== null && this.catalog.modelsFor(id, authType).length > 0;
    return {
      source: live ? 'catalog' : 'bundled',
      version: live ? (this.catalog.version() ?? 0) : BUNDLED_CATALOG_PROVIDERS.version,
      providers: offeredProviders(live ?? [...bundledProviders().values()], hasModels),
    };
  }
}
