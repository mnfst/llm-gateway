import { Body, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { ProviderCatalogService, type ProviderCatalogResponse } from './provider-catalog.service';

/** The providers the dashboard offers, and the connect action for compatible ones. */
@Controller('api/v1/provider-catalog')
export class ProviderCatalogController {
  constructor(private readonly providers: ProviderCatalogService) {}

  @Get()
  list(): ProviderCatalogResponse {
    return this.providers.list();
  }

  @Post(':providerId/connect')
  async connect(
    @TenantCtx() ctx: TenantContext,
    @Param('providerId') providerId: string,
    @Body() body: { authType?: unknown; apiKey?: unknown },
  ) {
    if (!ctx.tenantId) throw new NotFoundException('Create a harness before connecting providers');
    const cp = await this.providers.connect(ctx.tenantId, ctx.userId, providerId, body ?? {});
    return { id: cp.id, name: cp.name, alias: cp.alias, provider: `custom:${cp.id}` };
  }
}
