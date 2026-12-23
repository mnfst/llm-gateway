import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Put,
} from '@nestjs/common';
import { isPageLayoutId, type PageLayoutId } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { PageLayoutActionDto } from './dto/page-layout-action.dto';
import { PageLayoutReplaceDto } from './dto/page-layout-replace.dto';
import { PageLayoutsService } from './page-layouts.service';

/**
 * The layout of the dashboard pages (the Overview), arranged for the whole
 * tenant. The `mnfst layout` commands and the MCP `manifest_page_layout_*`
 * tools call the same service.
 */
@Controller('api/v1/page-layouts')
export class PageLayoutsController {
  constructor(private readonly pageLayouts: PageLayoutsService) {}

  @Get(':page')
  getLayout(@TenantCtx() ctx: TenantContext, @Param('page') page: string) {
    return this.pageLayouts.get(ctx.tenantId, this.pageId(page));
  }

  /** The whole layout at once: the dashboard's Save. */
  @Put(':page')
  replaceLayout(
    @TenantCtx() ctx: TenantContext,
    @Param('page') page: string,
    @Body() body: PageLayoutReplaceDto,
  ) {
    const id = this.pageId(page);
    return this.pageLayouts.replace(this.tenantId(ctx), id, body);
  }

  /** One change: hide, show, move or resize a block. */
  @Patch(':page')
  changeLayout(
    @TenantCtx() ctx: TenantContext,
    @Param('page') page: string,
    @Body() body: PageLayoutActionDto,
  ) {
    const id = this.pageId(page);
    return this.pageLayouts.apply(this.tenantId(ctx), id, body);
  }

  @Delete(':page')
  resetLayout(@TenantCtx() ctx: TenantContext, @Param('page') page: string) {
    return this.pageLayouts.reset(ctx.tenantId, this.pageId(page));
  }

  private pageId(page: string): PageLayoutId {
    if (!isPageLayoutId(page)) throw new NotFoundException(`There is no page named "${page}".`);
    return page;
  }

  /** A layout belongs to a tenant, and an account gets its tenant with its first key. */
  private tenantId(ctx: TenantContext): string {
    if (!ctx.tenantId) throw new BadRequestException('Create a key before arranging a page.');
    return ctx.tenantId;
  }
}
