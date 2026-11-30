import { Controller, Get } from '@nestjs/common';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import type { TenantModelDeprecations } from './model-deprecation.types';
import { ModelDeprecationsService } from './model-deprecations.service';

/**
 * Deprecated and soon-to-be-retired models among the ones the calling tenant
 * routes to or can pick. Session/API-key guarded like the rest of the
 * dashboard API, and scoped to the caller's tenant.
 */
@Controller('api/v1')
export class ModelDeprecationsController {
  constructor(private readonly deprecations: ModelDeprecationsService) {}

  @Get('model-deprecations')
  getModelDeprecations(@TenantCtx() ctx: TenantContext): Promise<TenantModelDeprecations> {
    return this.deprecations.getForTenant(ctx.tenantId);
  }
}
