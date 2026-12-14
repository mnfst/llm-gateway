import { Module } from '@nestjs/common';
import { ModelDiscoveryModule } from '../model-discovery/model-discovery.module';
import { RoutingCoreModule } from '../routing/routing-core/routing-core.module';
import { ModelDeprecationCatalogService } from './model-deprecation-catalog.service';
import { ModelDeprecationsController } from './model-deprecations.controller';
import { ModelDeprecationsService } from './model-deprecations.service';

@Module({
  // RoutingCoreModule exports the agent, tier, specificity and header tier
  // repositories this module reads.
  imports: [RoutingCoreModule, ModelDiscoveryModule],
  controllers: [ModelDeprecationsController],
  providers: [ModelDeprecationCatalogService, ModelDeprecationsService],
  exports: [ModelDeprecationCatalogService, ModelDeprecationsService],
})
export class ModelDeprecationsModule {}
