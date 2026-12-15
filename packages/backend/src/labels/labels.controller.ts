import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { formatLabel, validateLabelFilters } from 'manifest-shared';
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

  /**
   * One label value, for the label page: the keys that carry it and when it
   * was first and last seen. The value follows the analytics filter rule
   * (S4-D1), so a value the header stored with a comma has a page too.
   */
  @Get('labels/:name/:value')
  async getLabelValue(
    @TenantCtx() ctx: TenantContext,
    @Param('name') labelName: string,
    @Param('value') labelValue: string,
  ) {
    const problem = validateLabelFilters({ [labelName]: labelValue }, 1);
    if (problem) throw new BadRequestException(problem);
    const detail = await this.tenantLabels.getPair(ctx.tenantId, labelName, labelValue);
    if (!detail) {
      throw new NotFoundException(
        `No request or key uses ${formatLabel(labelName, labelValue)} yet.`,
      );
    }
    return detail;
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
