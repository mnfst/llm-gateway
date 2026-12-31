import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import type { ConnectionModels, ModelsReplaced } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { ConnectionRemovalService } from './connection-removal.service';
import { ModelFixDto } from './dto/model-fix.dto';
import { ConnectionModelsDto } from './dto/model-selection.dto';
import { ModelSelectionService } from './model-selection.service';

/** One connection: the models the account uses on it, and its removal. */
@Controller('api/v1/providers/connections')
export class ConnectionModelsController {
  constructor(
    private readonly selection: ModelSelectionService,
    private readonly removal: ConnectionRemovalService,
  ) {}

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

  /**
   * Removes the connection: its credential goes, its history stays. A use it
   * served is refused (409) unless the body says what replaces it.
   */
  @Delete(':id')
  async remove(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Body() fix: ModelFixDto,
  ): Promise<{ ok: true } & ModelsReplaced> {
    if (!ctx.tenantId) throw new NotFoundException(`Connection not found: ${id}`);
    return { ok: true, ...(await this.removal.remove(ctx.tenantId, id, fix, ctx.userId)) };
  }

  /** Erases what a removed connection served. Asks for `?confirm=true`. */
  @Delete(':id/history')
  async eraseHistory(
    @TenantCtx() ctx: TenantContext,
    @Param('id') id: string,
    @Query('confirm') confirm?: string,
  ): Promise<{ ok: true }> {
    if (confirm !== 'true') {
      throw new BadRequestException('Erasing the history cannot be undone: send confirm=true.');
    }
    if (!ctx.tenantId) throw new NotFoundException(`Connection not found: ${id}`);
    await this.removal.eraseHistory(ctx.tenantId, id);
    return { ok: true };
  }
}
