import { Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import type { ConnectionModels } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { ConnectionModelsDto } from './dto/model-selection.dto';
import { ModelSelectionService } from './model-selection.service';

/** The models of one connection: which the account uses, and which are new. */
@Controller('api/v1/providers/connections')
export class ConnectionModelsController {
  constructor(private readonly selection: ModelSelectionService) {}

  @Get(':id/models')
  async read(@TenantCtx() ctx: TenantContext, @Param('id') id: string): Promise<ConnectionModels> {
    const models = await this.selection.read(ctx.tenantId, id);
    if (!models) throw new NotFoundException(`Connection not found: ${id}`);
    return models;
  }

  /** The whole choice: these models and no other, or `null` for every model. */
  @Put(':id/models')
  async replace(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() body: ConnectionModelsDto,
  ): Promise<ConnectionModels> {
    if (!ctx.tenantId) throw new NotFoundException(`Connection not found: ${id}`);
    await this.selection.apply(ctx.tenantId, [{ connection_id: id, models: body.models }]);
    return this.read(ctx, id);
  }
}
