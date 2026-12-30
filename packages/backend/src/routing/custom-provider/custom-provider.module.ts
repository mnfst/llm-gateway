import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomProvider } from '../../entities/custom-provider.entity';
import { RoutingCoreModule } from '../routing-core/routing-core.module';
import { ModelPricesModule } from '../../model-prices/model-prices.module';
import { CustomProviderController } from './custom-provider.controller';
import { CustomProviderService } from './custom-provider.service';
import { CustomModelSyncService } from './custom-model-sync.service';

@Module({
  imports: [TypeOrmModule.forFeature([CustomProvider]), RoutingCoreModule, ModelPricesModule],
  controllers: [CustomProviderController],
  providers: [CustomProviderService, CustomModelSyncService],
  exports: [CustomProviderService, CustomModelSyncService],
})
export class CustomProviderModule {}
