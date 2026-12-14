import { Module } from '@nestjs/common';
import { TelemetryModule } from '../telemetry/telemetry.module';
import { DiscoveryController } from './discovery.controller';
import { DiscoverySyncService } from './discovery-sync.service';

@Module({
  // The survey carries the same anonymous install id the telemetry report does.
  imports: [TelemetryModule],
  controllers: [DiscoveryController],
  providers: [DiscoverySyncService],
})
export class DiscoveryModule {}
