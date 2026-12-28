import { Body, Controller, Get, NotFoundException, Param, Put } from '@nestjs/common';
import type { ConnectionModels, ModelsReplaced } from 'manifest-shared';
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
    @Body() { models, ...fix }: ConnectionModelsDto,
  ): Promise<ConnectionModels & ModelsReplaced> {
    if (!ctx.tenantId) throw new NotFoundException(`Connection not found: ${id}`);
    const change = [{ connection_id: id, models }];
    const replaced = await this.selection.apply(ctx.tenantId, change, fix, ctx.userId);
    return { ...(await this.read(ctx, id)), ...replaced };
  }
}
