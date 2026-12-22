import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { SaveListViewDto } from './dto/save-list-view.dto';
import {
  isListId,
  normalizeListViewColumns,
  validateListViewColumns,
  type ListId,
} from './list-view-rules';
import { ListViewsService } from './list-views.service';

/** The columns of the dashboard lists (Keys, Requests), saved for the whole tenant. */
@Controller('api/v1/list-views')
export class ListViewsController {
  constructor(private readonly listViews: ListViewsService) {}

  /** `columns` is null while the list shows its default columns. */
  @Get(':list')
  async getView(@TenantCtx() ctx: TenantContext, @Param('list') list: string) {
    const id = this.listId(list);
    return { list: id, columns: ctx.tenantId ? await this.listViews.get(ctx.tenantId, id) : null };
  }

  @Put(':list')
  async saveView(
    @TenantCtx() ctx: TenantContext,
    @Param('list') list: string,
    @Body() body: SaveListViewDto,
  ) {
    const id = this.listId(list);
    const problem = validateListViewColumns(body.columns);
    if (problem) throw new BadRequestException(problem);
    const columns = normalizeListViewColumns(body.columns);
    await this.listViews.save(this.tenantId(ctx), id, columns);
    return { list: id, columns };
  }

  @Delete(':list')
  async resetView(@TenantCtx() ctx: TenantContext, @Param('list') list: string) {
    const id = this.listId(list);
    if (ctx.tenantId) await this.listViews.reset(ctx.tenantId, id);
    return { list: id, columns: null };
  }

  private listId(list: string): ListId {
    if (!isListId(list)) throw new NotFoundException(`There is no list named "${list}".`);
    return list;
  }

  /** A view belongs to a tenant, and an account gets its tenant with its first key. */
  private tenantId(ctx: TenantContext): string {
    if (!ctx.tenantId) throw new BadRequestException('Create a key before saving a view.');
    return ctx.tenantId;
  }
}
