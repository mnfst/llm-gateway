import { CacheTTL } from '@nestjs/cache-manager';
import { Controller, Get, NotFoundException, Param, Query, UseInterceptors } from '@nestjs/common';
import { DASHBOARD_CACHE_TTL_MS } from '../common/constants/cache.constants';
import { filterModels, type ModelItem, type ModelUsage } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { DashboardReadInterceptor } from '../common/interceptors/dashboard-read.interceptor';
import { UserCacheInterceptor } from '../common/interceptors/user-cache.interceptor';
import { ListModelsQueryDto, toModelFilter } from './dto/list-models-query.dto';
import { StoreCatalogService } from './store-catalog.service';
import { StoreUsageService } from './store-usage.service';

/**
 * Every model the account can get or already uses. Config only: usage comes
 * from its own endpoint, so opening the page never waits on the request history.
 */
@Controller('api/v1/models')
export class StoreController {
  constructor(
    private readonly catalog: StoreCatalogService,
    private readonly usage: StoreUsageService,
  ) {}

  @Get()
  async listModels(
    @TenantCtx() ctx: TenantContext,
    @Query() query: ListModelsQueryDto,
  ): Promise<{ models: ModelItem[] }> {
    const models = await this.catalog.listModels(ctx.tenantId);
    return { models: filterModels(models, toModelFilter(query)) };
  }

  @Get('usage')
  @UseInterceptors(DashboardReadInterceptor, UserCacheInterceptor)
  @CacheTTL(DASHBOARD_CACHE_TTL_MS)
  async listUsage(@TenantCtx() ctx: TenantContext): Promise<{ models: ModelUsage[] }> {
    return { models: await this.usage.getUsage(ctx.tenantId) };
  }

  @Get(':maker/:slug')
  async getModel(
    @TenantCtx() ctx: TenantContext,
    @Param('maker') maker: string,
    @Param('slug') slug: string,
  ): Promise<ModelItem> {
    const model = await this.catalog.findModel(ctx.tenantId, `${maker}/${slug}`);
    if (!model) throw new NotFoundException(`There is no model "${maker}/${slug}".`);
    return model;
  }
}
