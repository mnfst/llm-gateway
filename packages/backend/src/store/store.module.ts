import { Module } from '@nestjs/common';
import { ModelDiscoveryModule } from '../model-discovery/model-discovery.module';
import { ModelPricesModule } from '../model-prices/model-prices.module';
import { RoutingCoreModule } from '../routing/routing-core/routing-core.module';
import { ConnectionModelsController } from './connection-models.controller';
import { ConnectionRemovalService } from './connection-removal.service';
import { KeyLimitsController } from './key-limits.controller';
import { KeyLimitsService } from './key-limits.service';
import { ModelReplaceController } from './model-replace.controller';
import { ModelImpactService } from './model-impact.service';
import { ModelOverviewService } from './model-overview.service';
import { ModelReplaceService } from './model-replace.service';
import { ModelSelectionService } from './model-selection.service';
import { ModelUsesService } from './model-uses.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreKeysService } from './store-keys.service';
import { StoreUsageService } from './store-usage.service';
import { PublicStoreController } from './public-store.controller';
import { StoreController } from './store.controller';

const STORE_SERVICES = [
  ConnectionRemovalService,
  KeyLimitsService,
  ModelImpactService,
  ModelOverviewService,
  ModelReplaceService,
  ModelSelectionService,
  ModelUsesService,
  StoreCatalogService,
  StoreKeysService,
  StoreUsageService,
];

@Module({
  // RoutingCoreModule exports the repositories and the parameter specs read here.
  imports: [RoutingCoreModule, ModelDiscoveryModule, ModelPricesModule],
  controllers: [
    ModelReplaceController,
    StoreController,
    ConnectionModelsController,
    KeyLimitsController,
    PublicStoreController,
  ],
  providers: STORE_SERVICES,
  exports: STORE_SERVICES,
})
export class StoreModule {}
