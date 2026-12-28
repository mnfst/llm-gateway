import { AnalyticsScopeService } from '../services/analytics-scope.service';
import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { CACHE_MANAGER, CacheTTL } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { TagRangeQueryDto } from '../dto/tag-query.dto';
import { AUTOFIX_TS_DIMENSIONS } from '../services/autofix-stats.service';
import { AutofixStatsService } from '../services/autofix-stats.service';
import { TenantCtx, TenantContext } from '../../common/decorators/tenant-context.decorator';
import { UserCacheInterceptor } from '../../common/interceptors/user-cache.interceptor';
import { DASHBOARD_CACHE_TTL_MS } from '../../common/constants/cache.constants';
import { DashboardReadInterceptor } from '../../common/interceptors/dashboard-read.interceptor';

class AutofixTimeseriesQueryDto extends TagRangeQueryDto {
  @IsOptional()
  @IsString()
  @IsIn([...AUTOFIX_TS_DIMENSIONS])
  by?: string;

  @IsOptional()
  @IsString()
  failed_only?: string;
}

@Controller('api/v1')
@UseInterceptors(UserCacheInterceptor)
@CacheTTL(DASHBOARD_CACHE_TTL_MS)
export class AutofixAnalyticsController {
  constructor(
    private readonly analyticsScope: AnalyticsScopeService,
    private readonly autofixStats: AutofixStatsService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  @Get('autofix/status')
  async getStatus(@TenantCtx() ctx: TenantContext) {
    return this.autofixStats.getWorkspaceStatus(ctx.tenantId);
  }

  /** Enable Autofix for every agent in the workspace and record consent. */
  @Post('autofix/enable-all')
  async enableAll(@TenantCtx() ctx: TenantContext) {
    if (!ctx.tenantId) {
      throw new BadRequestException('No workspace resolved');
    }
    const result = await this.autofixStats.enableAll(ctx.tenantId);
    // UserCacheInterceptor keys GET /autofix/status as `${tenantId}:/api/v1/autofix/status`.
    // Bust it so a subsequent status read reflects the consent just recorded —
    // otherwise a second tab can re-show the modal for the dashboard TTL.
    await this.cacheManager.del(`${ctx.tenantId}:/api/v1/autofix/status`);
    return result;
  }

  @Get('overview/autofix-stats')
  @UseInterceptors(DashboardReadInterceptor)
  async getStats(@Query() query: TagRangeQueryDto, @TenantCtx() ctx: TenantContext) {
    return this.autofixStats.getStats({
      tenantId: ctx.tenantId,
      range: query.range,
      agentScope: await this.analyticsScope.resolve(ctx.tenantId, query.agent_name),
      tagFilters: query.tag_filters,
    });
  }

  @Get('overview/autofix-timeseries')
  @UseInterceptors(DashboardReadInterceptor)
  async getTimeseries(@Query() query: AutofixTimeseriesQueryDto, @TenantCtx() ctx: TenantContext) {
    return this.autofixStats.getTimeseries({
      tenantId: ctx.tenantId,
      range: query.range,
      by: query.by,
      agentScope: await this.analyticsScope.resolve(ctx.tenantId, query.agent_name),
      failedOnly: query.failed_only === 'true',
      tagFilters: query.tag_filters,
    });
  }

  @Get('overview/autofix-per-agent')
  @UseInterceptors(DashboardReadInterceptor)
  async getPerAgent(@Query() query: TagRangeQueryDto, @TenantCtx() ctx: TenantContext) {
    return this.autofixStats.getPerAgentStats({
      tenantId: ctx.tenantId,
      range: query.range,
      tagFilters: query.tag_filters,
    });
  }

  @Get('overview/autofix-per-provider')
  @UseInterceptors(DashboardReadInterceptor)
  async getPerProvider(@Query() query: TagRangeQueryDto, @TenantCtx() ctx: TenantContext) {
    return this.autofixStats.getPerProviderStats({
      tenantId: ctx.tenantId,
      range: query.range,
      agentScope: await this.analyticsScope.resolve(ctx.tenantId, query.agent_name),
      tagFilters: query.tag_filters,
    });
  }

  @Get('overview/autofix-per-model')
  @UseInterceptors(DashboardReadInterceptor)
  async getPerModel(@Query() query: TagRangeQueryDto, @TenantCtx() ctx: TenantContext) {
    return this.autofixStats.getPerModelStats({
      tenantId: ctx.tenantId,
      range: query.range,
      agentScope: await this.analyticsScope.resolve(ctx.tenantId, query.agent_name),
      tagFilters: query.tag_filters,
    });
  }
}
