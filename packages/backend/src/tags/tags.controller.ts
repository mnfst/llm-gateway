import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { formatTag, normalizeTagValue, validateTagFilters, validateTagName } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { AgentListCacheService } from '../common/services/agent-list-cache.service';
import { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import { BulkTagsDto } from './dto/bulk-tags.dto';
import { AgentTagsService } from './agent-tags.service';
import { TenantTagsService } from './tenant-tags.service';
import { ReservedTagNamesInterceptor } from './reserved-tag-names.interceptor';

@Controller('api/v1')
export class TagsController {
  constructor(
    private readonly tenantTags: TenantTagsService,
    private readonly agentTags: AgentTagsService,
    private readonly agentListCache: AgentListCacheService,
    private readonly eventBus: IngestEventBusService,
  ) {}

  /** Every tag name the tenant used, with its values and the keys that carry each. */
  @Get('tags')
  async listTags(@TenantCtx() ctx: TenantContext) {
    return this.tenantTags.list(ctx.tenantId);
  }

  /**
   * One tag value, for the tag page: the keys that carry it and when it
   * was first and last seen. The name and value follow the rules of a key's
   * tags; the platform filter key is not a tag name, so it has no page.
   */
  @Get('tags/:name/:value')
  async getTagValue(
    @TenantCtx() ctx: TenantContext,
    @Param('name') tagName: string,
    @Param('value') tagValue: string,
  ) {
    const problem = validateTagName(tagName) ?? validateTagFilters({ [tagName]: tagValue }, 1);
    if (problem) throw new BadRequestException(problem);
    // The check above reads the value normalized, and keys store it normalized.
    const value = normalizeTagValue(tagValue);
    const detail = await this.tenantTags.getPair(ctx.tenantId, tagName, value);
    if (!detail) {
      throw new NotFoundException(`No request or key uses ${formatTag(tagName, value)} yet.`);
    }
    return detail;
  }

  @Post('agent-tags/bulk')
  @UseInterceptors(ReservedTagNamesInterceptor)
  async bulkUpdate(@TenantCtx() ctx: TenantContext, @Body() body: BulkTagsDto) {
    const result = await this.agentTags.bulkUpdate(ctx.tenantId, body);
    if (ctx.tenantId) {
      await this.agentListCache.invalidate(ctx.tenantId);
      this.eventBus.emit(ctx.tenantId, 'agent', ctx.userId);
    }
    return result;
  }
}
