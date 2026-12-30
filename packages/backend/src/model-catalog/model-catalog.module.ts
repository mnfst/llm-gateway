import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomProvider } from '../entities/custom-provider.entity';
import { InstallMetadata } from '../entities/install-metadata.entity';
import { ModelCatalogSnapshot } from '../entities/model-catalog-snapshot.entity';
import { CustomProviderModule } from '../routing/custom-provider/custom-provider.module';
import { ProviderParamSpecModule } from '../routing/routing-core/provider-param-spec.module';
import { CatalogCustomProviderSyncService } from './catalog-custom-provider-sync.service';
import { CatalogParamSyncService } from './catalog-param-sync.service';
import { ModelCatalogController } from './model-catalog.controller';
import { ModelCatalogService } from './model-catalog.service';
import { ModelCatalogStore } from './model-catalog.store';
import { ProviderCatalogController } from './provider-catalog.controller';
import { ProviderCatalogService } from './provider-catalog.service';

/**
 * Manifest's model catalog client, the provider list the dashboard offers,
 * and the connect path for compatible providers. Global so model discovery
 * can read the catalog without importing this module (discovery sits below
 * most modules and already fights import cycles).
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([InstallMetadata, CustomProvider, ModelCatalogSnapshot]),
    CustomProviderModule,
    ProviderParamSpecModule,
  ],
  controllers: [ModelCatalogController, ProviderCatalogController],
  providers: [
    ModelCatalogService,
    ModelCatalogStore,
    ProviderCatalogService,
    CatalogCustomProviderSyncService,
    CatalogParamSyncService,
  ],
  exports: [ModelCatalogService],
})
export class ModelCatalogModule {}
