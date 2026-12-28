import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentMessage } from '../entities/agent-message.entity';
import { ModelDiscoveryModule } from '../model-discovery/model-discovery.module';
import { ModelPricesModule } from '../model-prices/model-prices.module';
import { ProviderParamSpecModule } from '../routing/routing-core/provider-param-spec.module';
import { StoreCatalogService } from './store-catalog.service';
import { StoreUsageService } from './store-usage.service';
import { StoreController } from './store.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([AgentMessage]),
    ModelDiscoveryModule,
    ModelPricesModule,
    ProviderParamSpecModule,
  ],
  controllers: [StoreController],
  providers: [StoreCatalogService, StoreUsageService],
  exports: [StoreCatalogService, StoreUsageService],
})
export class StoreModule {}
