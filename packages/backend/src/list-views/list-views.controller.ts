import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
} from '@nestjs/common';
import { isListViewId, type ListViewId } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { ListViewActionDto } from './dto/list-view-action.dto';
import { ListViewsService } from './list-views.service';

/**
 * The columns of the dashboard lists (Keys, Requests), arranged for the whole
 * tenant. The `mnfst view` commands and the MCP `manifest_list_view_*` tools
 * call the same service.
 */
@Controller('api/v1/list-views')
export class ListViewsController {
  constructor(private readonly listViews: ListViewsService) {}

  @Get(':list')
  getView(@TenantCtx() ctx: TenantContext, @Param('list') list: string) {
    return this.listViews.get(ctx.tenantId, this.listId(list));
  }

  /** One change: hide, show, rename or move a column. */
  @Patch(':list')
  changeView(
    @TenantCtx() ctx: TenantContext,
    @Param('list') list: string,
    @Body() body: ListViewActionDto,
  ) {
    const id = this.listId(list);
    // A view belongs to a tenant, and an account gets its tenant with its first key.
    if (!ctx.tenantId) throw new BadRequestException('Create a key before arranging a list.');
    return this.listViews.apply(ctx.tenantId, id, body);
  }

  @Delete(':list')
  resetView(@TenantCtx() ctx: TenantContext, @Param('list') list: string) {
    return this.listViews.reset(ctx.tenantId, this.listId(list));
  }

  private listId(list: string): ListViewId {
    if (!isListViewId(list)) throw new NotFoundException(`There is no list named "${list}".`);
    return list;
  }
}
