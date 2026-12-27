import { AnalyticsScopeService, type AgentScope } from '../services/analytics-scope.service';
import { Controller, Get, Optional, Query, UseInterceptors } from '@nestjs/common';
import { CacheTTL } from '@nestjs/cache-manager';
import { RangeQueryDto } from '../../common/dto/range-query.dto';
import { isHourlyRange } from '../../common/utils/range.util';
import { AggregationService } from '../services/aggregation.service';
import { TimeseriesQueriesService } from '../services/timeseries-queries.service';
import { TenantCtx, TenantContext } from '../../common/decorators/tenant-context.decorator';
import { UserCacheInterceptor } from '../../common/interceptors/user-cache.interceptor';
import { DASHBOARD_CACHE_TTL_MS } from '../../common/constants/cache.constants';
import { ProviderService } from '../../routing/routing-core/provider.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { computeTrend } from '../services/query-helpers';
import { MessagesQueryService } from '../services/messages-query.service';
import { OverviewQueryDto } from '../dto/overview-query.dto';
import { GroupedRangeQueryDto, TagRangeQueryDto, groupByTagName } from '../dto/tag-query.dto';
import type { TagFilters } from 'manifest-shared';
import { DashboardReadInterceptor } from '../../common/interceptors/dashboard-read.interceptor';

/** Sum the timeseries buckets into current-window totals for the summary cards. */
function sumTimeseries(tsData: {
  tokenUsage: { input_tokens: number; output_tokens: number }[];
  costUsage: { cost: number }[];
  messageUsage: { count: number }[];
}): { input: number; output: number; cost: number; messages: number } {
  let input = 0;
  let output = 0;
  for (const b of tsData.tokenUsage) {
    input += b.input_tokens;
    output += b.output_tokens;
  }
  const cost = tsData.costUsage.reduce((sum, b) => sum + b.cost, 0);
  const messages = tsData.messageUsage.reduce((sum, b) => sum + b.count, 0);
  return { input, output, cost, messages };
}

/**
 * The Overview counts requests whose model the caller pinned in the body
 * (routing_reason 'direct') on a key's page too. A key whose agent always names
 * its model still has traffic: hiding it showed "No activity yet" and zeroed
 * cards above a chart full of requests.
 */
const EXCLUDE_DIRECT = false;

@Controller('api/v1')
@UseInterceptors(DashboardReadInterceptor, UserCacheInterceptor)
@CacheTTL(DASHBOARD_CACHE_TTL_MS)
export class OverviewController {
  constructor(
    private readonly analyticsScope: AnalyticsScopeService,
    private readonly aggregation: AggregationService,
    private readonly timeseries: TimeseriesQueriesService,
    private readonly providerService: ProviderService,
    @InjectRepository(AgentEnabledProvider)
    private readonly enabledProviderRepo: Repository<AgentEnabledProvider>,
    @Optional()
    private readonly messagesQuery?: MessagesQueryService,
  ) {}

  @Get('overview')
  async getOverview(@Query() query: OverviewQueryDto, @TenantCtx() ctx: TenantContext) {
    const range = query.range ?? '24h';
    const agentScope = await this.analyticsScope.resolve(ctx.tenantId, query.agent_name);
    const fast = query.fast === 'true';
    const hourly = isHourlyRange(range);
    const tenantId = ctx.tenantId;
    const tagFilters = query.tag_filters;
    const excludeDirect = EXCLUDE_DIRECT;

    const [
      prevMetrics,
      requestReliability,
      tsData,
      costByModel,
      recentActivity,
      activeSkills,
      hasData,
      hasProviders,
    ] = await Promise.all([
      // The overview excludes the reserved Playground (is_playground) agent's
      // traffic EVERYWHERE: the per-agent/per-provider charts on the same page
      // always drop it, so the summary cards, the aggregate timeseries and the
      // breakdown widgets must agree or the page contradicts itself. Every call
      // below passes excludePlayground=true so has_data and the visible widgets
      // never disagree (a Playground-only tenant reads as empty, not a populated
      // state painted over blank charts).
      //
      // `excludeDirect` rides along on exactly the same rule: every widget on
      // this page has to drop it or none of them can.
      //
      // The current-window summary is derived from the timeseries buckets
      // below (which scan the same Playground-excluded rows), so we only query
      // the previous window here for the trend arrows instead of repeating the
      // full current+previous double-scan.
      this.aggregation.getPreviousWindowMetrics(
        range,
        tenantId,
        agentScope,
        true,
        excludeDirect,
        tagFilters,
      ),
      fast
        ? Promise.resolve(null)
        : this.aggregation.getRequestReliability(
            range,
            tenantId,
            agentScope,
            true,
            excludeDirect,
            tagFilters,
          ),
      this.timeseries.getTimeseries(
        range,
        tenantId,
        hourly,
        agentScope,
        undefined,
        undefined,
        true,
        undefined,
        undefined,
        excludeDirect,
        tagFilters,
      ),
      fast
        ? Promise.resolve([])
        : this.timeseries.getCostByModel(
            range,
            tenantId,
            agentScope,
            true,
            excludeDirect,
            tagFilters,
          ),
      fast
        ? Promise.resolve([])
        : this.getRecentActivity(range, tenantId, agentScope, excludeDirect, tagFilters),
      fast
        ? Promise.resolve([])
        : this.timeseries.getActiveSkills(
            range,
            tenantId,
            agentScope,
            true,
            excludeDirect,
            tagFilters,
          ),
      // has_data says whether the key or account has any traffic at all, so a
      // tag filter that matches nothing shows empty charts, not onboarding.
      this.aggregation.hasAnyData(tenantId, agentScope, true, excludeDirect),
      this.hasActiveProviders(tenantId, agentScope),
    ]);

    const summary = AggregationService.buildSummary(sumTimeseries(tsData), prevMetrics);
    if (requestReliability) {
      summary.messages = {
        value: requestReliability.total,
        trend_pct: computeTrend(requestReliability.total, requestReliability.previous_total),
      };
    }
    return {
      summary: {
        tokens_today: summary.tokens.tokens_today,
        cost_today: summary.cost,
        messages: summary.messages,
        services_hit: { total: 0, healthy: 0, issues: 0 },
      },
      token_usage: tsData.tokenUsage,
      cost_usage: tsData.costUsage,
      message_usage: tsData.messageUsage,
      cost_by_model: costByModel,
      recent_activity: recentActivity,
      active_skills: activeSkills,
      request_reliability: requestReliability,
      has_data: hasData,
      has_providers: hasProviders,
    };
  }

  /**
   * `fast=true` skips the two fields no dashboard panel shows, as on `overview`:
   * request reliability reads every request of two windows, and the visible
   * panels would wait for it.
   */
  @Get('overview/details')
  async getOverviewDetails(@Query() query: OverviewQueryDto, @TenantCtx() ctx: TenantContext) {
    const range = query.range ?? '24h';
    const agentScope = await this.analyticsScope.resolve(ctx.tenantId, query.agent_name);
    const fast = query.fast === 'true';
    const excludeDirect = EXCLUDE_DIRECT;
    const tagFilters = query.tag_filters;
    const [costByModel, recentActivity, requestReliability, activeSkills] = await Promise.all([
      this.timeseries.getCostByModel(
        range,
        ctx.tenantId,
        agentScope,
        true,
        excludeDirect,
        tagFilters,
      ),
      this.getRecentActivity(range, ctx.tenantId, agentScope, excludeDirect, tagFilters),
      fast
        ? Promise.resolve(null)
        : this.aggregation.getRequestReliability(
            range,
            ctx.tenantId,
            agentScope,
            true,
            excludeDirect,
            tagFilters,
          ),
      fast
        ? Promise.resolve([])
        : this.timeseries.getActiveSkills(
            range,
            ctx.tenantId,
            agentScope,
            true,
            excludeDirect,
            tagFilters,
          ),
    ]);
    return {
      cost_by_model: costByModel,
      recent_activity: recentActivity,
      request_reliability: requestReliability,
      active_skills: activeSkills,
    };
  }

  /** Model usage panel on its own, so it neither waits on nor blocks the other panels. */
  @Get('overview/model-usage')
  async getModelUsage(@Query() query: TagRangeQueryDto, @TenantCtx() ctx: TenantContext) {
    const range = query.range ?? '24h';
    const agentScope = await this.analyticsScope.resolve(ctx.tenantId, query.agent_name);
    return this.timeseries.getCostByModel(
      range,
      ctx.tenantId,
      agentScope,
      true,
      EXCLUDE_DIRECT,
      query.tag_filters,
    );
  }

  @Get('overview/per-agent-timeseries')
  async getPerAgentTimeseries(
    @Query() query: GroupedRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly } = this.deriveTimeseriesArgs(query);
    return this.timeseries.getPerAgentTimeseries(
      range,
      ctx.tenantId,
      hourly,
      undefined,
      undefined,
      undefined,
      undefined,
      this.seriesTagOptions(query),
    );
  }

  @Get('overview/per-agent-message-timeseries')
  async getPerAgentMessageTimeseries(
    @Query() query: GroupedRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly } = this.deriveTimeseriesArgs(query);
    return this.timeseries.getPerAgentMessageTimeseries(
      range,
      ctx.tenantId,
      hourly,
      undefined,
      undefined,
      undefined,
      undefined,
      this.seriesTagOptions(query),
    );
  }

  @Get('overview/per-agent-cost-timeseries')
  async getPerAgentCostTimeseries(
    @Query() query: GroupedRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly } = this.deriveTimeseriesArgs(query);
    return this.timeseries.getPerAgentCostTimeseries(
      range,
      ctx.tenantId,
      hourly,
      undefined,
      undefined,
      undefined,
      undefined,
      this.seriesTagOptions(query),
    );
  }

  @Get('overview/agents/usage')
  async getOverviewAgentsUsage(
    @Query() query: GroupedRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly } = this.deriveTimeseriesArgs(query);
    return this.timeseries.getAgentUsageTimeseries(
      range,
      ctx.tenantId,
      hourly,
      undefined,
      undefined,
      undefined,
      undefined,
      this.seriesTagOptions(query),
    );
  }

  @Get('overview/per-provider-timeseries')
  async getPerProviderTimeseries(
    @Query() query: TagRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getPerProviderTimeseries(
      range,
      ctx.tenantId,
      hourly,
      agentScope,
      query.tag_filters,
    );
  }

  @Get('overview/per-provider-message-timeseries')
  async getPerProviderMessageTimeseries(
    @Query() query: TagRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getPerProviderMessageTimeseries(
      range,
      ctx.tenantId,
      hourly,
      agentScope,
      query.tag_filters,
    );
  }

  @Get('overview/per-provider-cost-timeseries')
  async getPerProviderCostTimeseries(
    @Query() query: TagRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getPerProviderCostTimeseries(
      range,
      ctx.tenantId,
      hourly,
      agentScope,
      query.tag_filters,
    );
  }

  @Get('overview/providers/usage')
  async getOverviewProvidersUsage(
    @Query() query: TagRangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getProviderUsageTimeseries(
      range,
      ctx.tenantId,
      hourly,
      agentScope,
      query.tag_filters,
    );
  }

  @Get('overview/per-model-cost-timeseries')
  async getPerModelCostTimeseries(@Query() query: RangeQueryDto, @TenantCtx() ctx: TenantContext) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getPerModelCostTimeseries(range, ctx.tenantId, hourly, agentScope);
  }

  @Get('overview/per-model-timeseries')
  async getPerModelTimeseries(@Query() query: RangeQueryDto, @TenantCtx() ctx: TenantContext) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getPerModelTimeseries(range, ctx.tenantId, hourly, agentScope);
  }

  @Get('overview/per-model-message-timeseries')
  async getPerModelMessageTimeseries(
    @Query() query: RangeQueryDto,
    @TenantCtx() ctx: TenantContext,
  ) {
    const { range, hourly, agentScope } = await this.deriveScopedTimeseriesArgs(
      query,
      ctx.tenantId,
    );
    return this.timeseries.getPerModelMessageTimeseries(range, ctx.tenantId, hourly, agentScope);
  }

  /** The tag filter and tag group of a per-key chart query. */
  private seriesTagOptions(query: GroupedRangeQueryDto) {
    return {
      tagFilters: query.tag_filters,
      groupTag: groupByTagName(query.group_by),
    };
  }

  private deriveTimeseriesArgs(query: RangeQueryDto): { range: string; hourly: boolean } {
    const range = query.range ?? '24h';
    return { range, hourly: isHourlyRange(range) };
  }

  private async deriveScopedTimeseriesArgs(
    query: RangeQueryDto,
    tenantId: string | null,
  ): Promise<{ range: string; hourly: boolean; agentScope?: AgentScope }> {
    return {
      ...this.deriveTimeseriesArgs(query),
      agentScope: await this.analyticsScope.resolve(tenantId, query.agent_name),
    };
  }

  private async hasActiveProviders(
    tenantId: string | null,
    agentScope?: AgentScope,
  ): Promise<boolean> {
    if (!agentScope?.agentId || !tenantId) return false;
    try {
      const providers = await this.providerService.getProviders(tenantId);
      const activeProviderIds = new Set(providers.filter((p) => p.is_active).map((p) => p.id));
      if (activeProviderIds.size === 0) return false;
      const enabledRows = await this.enabledProviderRepo.find({
        where: { agent_id: agentScope.agentId },
      });
      return enabledRows.some((row) => activeProviderIds.has(row.tenant_provider_id));
    } catch {
      return false;
    }
  }

  private getRecentActivity(
    range: string,
    tenantId: string | null,
    agentScope: AgentScope | undefined,
    excludeDirect: boolean,
    tagFilters?: TagFilters,
  ) {
    return this.messagesQuery
      ? this.messagesQuery
          .getMessages({
            range,
            tenantId,
            agent_name: agentScope?.agentName,
            agentScope,
            limit: 5,
            include_total: false,
            include_filter_options: false,
            exclude_playground: true,
            exclude_direct: excludeDirect,
            tagFilters,
          })
          .then((result) => result.items)
      : this.timeseries.getRecentActivity(
          range,
          tenantId,
          5,
          agentScope,
          true,
          excludeDirect,
          tagFilters,
        );
  }
}
