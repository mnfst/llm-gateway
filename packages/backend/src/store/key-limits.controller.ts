import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import type { KeyLimits, ModelsReplaced } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { KeyLimitsDto, KeyLimitsQueryDto } from './dto/key-limits.dto';
import { KeyLimitsService } from './key-limits.service';

/** The models each key may use. */
@Controller('api/v1/agent-models')
export class KeyLimitsController {
  constructor(private readonly limits: KeyLimitsService) {}

  @Get()
  async read(
    @TenantCtx() ctx: TenantContext,
    @Query() query: KeyLimitsQueryDto,
  ): Promise<KeyLimits> {
    return this.limits.read(ctx.tenantId, query.agent);
  }

  /** The same change on every listed key, all or nothing. */
  @Patch()
  async change(
    @TenantCtx() ctx: TenantContext,
    @Body() { agents, replacements, replace_with, without_replacement, ...change }: KeyLimitsDto,
  ): Promise<{ updated: number } & ModelsReplaced> {
    const fix = { replacements, replace_with, without_replacement };
    return this.limits.apply(ctx.tenantId, [...new Set(agents)], change, ctx.userId, fix);
  }
}
