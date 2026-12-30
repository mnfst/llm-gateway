import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InstallMetadata } from '../entities/install-metadata.entity';
import { ModelCatalogSnapshot } from '../entities/model-catalog-snapshot.entity';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelDiscoveryModule } from '../model-discovery/model-discovery.module';
import { ProviderParamSpecModule } from '../routing/routing-core/provider-param-spec.module';
import { CatalogConnectionSyncService } from './catalog-connection-sync.service';
import { CatalogParamSyncService } from './catalog-param-sync.service';
import { ModelCatalogController } from './model-catalog.controller';
import { ModelCatalogService } from './model-catalog.service';
import { ModelCatalogStore } from './model-catalog.store';
import { ProviderCatalogController } from './provider-catalog.controller';
import { ProviderCatalogService } from './provider-catalog.service';

/**
 * Manifest's model catalog client and the provider list the dashboard offers.
 * Global so model discovery, connecting and pricing can read the catalog
 * without importing this module (they sit below most modules and already fight
 * import cycles).
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([InstallMetadata, ModelCatalogSnapshot, TenantProvider]),
    ModelDiscoveryModule,
    ProviderParamSpecModule,
  ],
  controllers: [ModelCatalogController, ProviderCatalogController],
  providers: [
    ModelCatalogService,
    ModelCatalogStore,
    ProviderCatalogService,
    CatalogConnectionSyncService,
    CatalogParamSyncService,
  ],
  exports: [ModelCatalogService, ProviderCatalogService],
})
export class ModelCatalogModule {}
