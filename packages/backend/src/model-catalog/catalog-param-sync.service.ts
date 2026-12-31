import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ProviderParamSpecService } from '../routing/routing-core/provider-param-spec.service';
import { ModelCatalogService } from './model-catalog.service';
import type { ModelCatalog } from './model-catalog.types';

/**
 * Hands the request parameters of each catalog version to the parameter
 * settings. They replace the modelparams.dev description of the same model;
 * models the catalog says nothing about keep theirs.
 */
@Injectable()
export class CatalogParamSyncService implements OnModuleInit {
  constructor(
    private readonly catalog: ModelCatalogService,
    private readonly specs: ProviderParamSpecService,
  ) {}

  onModuleInit(): void {
    this.catalog.onChange((catalog) => this.sync(catalog));
  }

  sync(catalog: ModelCatalog): void {
    const described = [...catalog.models.values()].flat().filter((m) => m.params !== null);
    this.specs.applyCatalog(
      described.map(({ provider, authType, id, wireId, status, params }) => ({
        provider,
        authType,
        model: id,
        status,
        ...(wireId ? { wireId } : {}),
        params,
      })),
    );
  }
}
