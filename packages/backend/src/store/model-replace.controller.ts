import { Body, Controller, Get, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common';
import type { ModelUses, ReplaceResult } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { DashboardReadInterceptor } from '../common/interceptors/dashboard-read.interceptor';
import { ModelUsesQueryDto, ReplaceModelDto, ReplaceUndoDto } from './dto/model-replace.dto';
import { ModelReplaceService } from './model-replace.service';
import { ModelUsesService } from './model-uses.service';

/** Where the keys use a model, and another one in its place. */
@Controller('api/v1/models')
export class ModelReplaceController {
  constructor(
    private readonly uses: ModelUsesService,
    private readonly replacing: ModelReplaceService,
  ) {}

  @Get('usages')
  @UseInterceptors(DashboardReadInterceptor)
  async listUses(
    @TenantCtx() ctx: TenantContext,
    @Query() query: ModelUsesQueryDto,
  ): Promise<ModelUses> {
    return this.uses.read(ctx.tenantId, query);
  }

  /** All or nothing. `dry_run` answers what would change and changes nothing. */
  @Post('replace')
  @HttpCode(200)
  async replace(
    @TenantCtx() ctx: TenantContext,
    @Body() { replacements, dry_run: dryRun, model, ...everywhere }: ReplaceModelDto,
  ): Promise<ReplaceResult> {
    const request =
      model === undefined ? { replacements: replacements! } : { model, ...everywhere };
    return this.replacing.replace(ctx.tenantId, request, { dryRun, userId: ctx.userId });
  }

  /** Takes the `undo` of a replacement, and refuses when the routing changed since. */
  @Post('replace/undo')
  @HttpCode(200)
  async undo(@TenantCtx() ctx: TenantContext, @Body() body: ReplaceUndoDto): Promise<{ ok: true }> {
    await this.replacing.undo(ctx.tenantId, body, ctx.userId);
    return { ok: true };
  }
}
