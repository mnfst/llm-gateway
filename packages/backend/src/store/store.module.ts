import { Module } from '@nestjs/common';
import { ModelDiscoveryModule } from '../model-discovery/model-discovery.module';
import { ModelPricesModule } from '../model-prices/model-prices.module';
import { RoutingCoreModule } from '../routing/routing-core/routing-core.module';
import { ConnectionModelsController } from './connection-models.controller';
import { KeyLimitsController } from './key-limits.controller';
import { KeyLimitsService } from './key-limits.service';
import { ModelSelectionService } from './model-selection.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreKeysService } from './store-keys.service';
import { StoreUsageService } from './store-usage.service';
import { StoreController } from './store.controller';

const STORE_SERVICES = [
  KeyLimitsService,
  ModelSelectionService,
  StoreCatalogService,
  StoreKeysService,
  StoreUsageService,
];

@Module({
  // RoutingCoreModule exports the repositories and the parameter specs read here.
  imports: [RoutingCoreModule, ModelDiscoveryModule, ModelPricesModule],
  controllers: [StoreController, ConnectionModelsController, KeyLimitsController],
  providers: STORE_SERVICES,
  exports: STORE_SERVICES,
})
export class StoreModule {}
