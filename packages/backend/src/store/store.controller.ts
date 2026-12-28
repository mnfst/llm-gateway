import { CacheTTL } from '@nestjs/cache-manager';
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { DASHBOARD_CACHE_TTL_MS } from '../common/constants/cache.constants';
import {
  filterModels,
  type ModelItem,
  type ModelKey,
  type ModelOverview,
  type ModelsReplaced,
  type StoreUsage,
} from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { DashboardReadInterceptor } from '../common/interceptors/dashboard-read.interceptor';
import { UserCacheInterceptor } from '../common/interceptors/user-cache.interceptor';
import { ListModelsQueryDto, toModelFilter } from './dto/list-models-query.dto';
import { ModelOverviewQueryDto } from './dto/model-overview-query.dto';
import { ModelSelectionsDto } from './dto/model-selection.dto';
import { ModelOverviewService } from './model-overview.service';
import { ModelSelectionService } from './model-selection.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreKeysService } from './store-keys.service';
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
    private readonly keys: StoreKeysService,
    private readonly selection: ModelSelectionService,
    private readonly overview: ModelOverviewService,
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
  async listUsage(@TenantCtx() ctx: TenantContext): Promise<StoreUsage> {
    return this.usage.getUsage(ctx.tenantId);
  }

  /** Turns models of any number of connections on and off, all or nothing. */
  @Patch('selection')
  async changeSelection(
    @TenantCtx() ctx: TenantContext,
    @Body() { changes, ...fix }: ModelSelectionsDto,
  ): Promise<{ ok: true } & ModelsReplaced> {
    if (!ctx.tenantId) throw new NotFoundException('Connection not found');
    const replaced = await this.selection.apply(ctx.tenantId, changes, fix, ctx.userId);
    return { ok: true, ...replaced };
  }

  @Get(':maker/:slug')
  async getModel(
    @TenantCtx() ctx: TenantContext,
    @Param('maker') maker: string,
    @Param('slug') slug: string,
  ): Promise<ModelItem> {
    const model = await this.catalog.findModel(ctx.tenantId, `${maker}/${slug}`);
    if (!model) throw notFound(maker, slug);
    return model;
  }

  /** Every key of the account: whether it can use the model, and where it does. */
  @Get(':maker/:slug/keys')
  @UseInterceptors(DashboardReadInterceptor)
  async listKeys(
    @TenantCtx() ctx: TenantContext,
    @Param('maker') maker: string,
    @Param('slug') slug: string,
  ): Promise<{ keys: ModelKey[] }> {
    const keys = await this.keys.listKeys(ctx.tenantId, `${maker}/${slug}`);
    if (!keys) throw notFound(maker, slug);
    return { keys };
  }

  /** What the account did with the model over a window, for one connection or key if asked. */
  @Get(':maker/:slug/overview')
  @UseInterceptors(DashboardReadInterceptor)
  async getOverview(
    @TenantCtx() ctx: TenantContext,
    @Param('maker') maker: string,
    @Param('slug') slug: string,
    @Query() query: ModelOverviewQueryDto,
  ): Promise<ModelOverview> {
    const overview = await this.overview.getOverview(ctx.tenantId, `${maker}/${slug}`, query);
    if (!overview) throw notFound(maker, slug);
    return overview;
  }
}

function notFound(maker: string, slug: string): NotFoundException {
  return new NotFoundException(`There is no model "${maker}/${slug}".`);
}
