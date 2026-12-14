import { Module } from '@nestjs/common';
import { LabelsController } from './labels.controller';
import { AgentLabelsService } from './agent-labels.service';
import { TenantLabelsService } from './tenant-labels.service';

@Module({
  controllers: [LabelsController],
  providers: [TenantLabelsService, AgentLabelsService],
  exports: [TenantLabelsService],
})
export class LabelsModule {}
