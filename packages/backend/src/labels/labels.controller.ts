import { Body, Controller, Get, Post } from '@nestjs/common';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { AgentListCacheService } from '../common/services/agent-list-cache.service';
import { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import { BulkLabelsDto } from './dto/bulk-labels.dto';
import { AgentLabelsService } from './agent-labels.service';
import { TenantLabelsService } from './tenant-labels.service';

@Controller('api/v1')
export class LabelsController {
  constructor(
    private readonly tenantLabels: TenantLabelsService,
    private readonly agentLabels: AgentLabelsService,
    private readonly agentListCache: AgentListCacheService,
    private readonly eventBus: IngestEventBusService,
  ) {}

  /** Every label name the tenant used, with its values and the keys that carry each. */
  @Get('labels')
  async listLabels(@TenantCtx() ctx: TenantContext) {
    return this.tenantLabels.list(ctx.tenantId);
  }

  @Post('agent-labels/bulk')
  async bulkUpdate(@TenantCtx() ctx: TenantContext, @Body() body: BulkLabelsDto) {
    const result = await this.agentLabels.bulkUpdate(ctx.tenantId, body);
    if (ctx.tenantId) {
      await this.agentListCache.invalidate(ctx.tenantId);
      this.eventBus.emit(ctx.tenantId, 'agent', ctx.userId);
    }
    return result;
  }
}
