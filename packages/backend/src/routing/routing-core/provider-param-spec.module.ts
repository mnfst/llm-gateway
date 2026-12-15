import { Module } from '@nestjs/common';
import { ProviderParamSpecService } from './provider-param-spec.service';

/**
 * The modelparams.dev catalog on its own, so model discovery can read it
 * without importing RoutingCoreModule (which already imports discovery).
 */
@Module({
  providers: [ProviderParamSpecService],
  exports: [ProviderParamSpecService],
})
export class ProviderParamSpecModule {}
