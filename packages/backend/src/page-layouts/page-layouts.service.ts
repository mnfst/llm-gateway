import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  PAGE_LAYOUT_COLUMNS,
  PAGE_LAYOUT_DEFINITIONS,
  applyPageLayoutAction,
  matchPageBlockRef,
  pageBlockLabel,
  parsePageLayout,
  resolvePageLayout,
  type PageBlock,
  type PageLayoutAction,
  type PageLayoutId,
  type SavedPageLayout,
} from 'manifest-shared';
import { PageLayout } from '../entities/page-layout.entity';
import { sqlNow } from '../common/utils/postgres-sql';

/** A block of a layout as every surface reads it: its id, its name and its width in columns. */
export interface PageBlockState {
  id: string;
  label: string;
  span: number;
}

export interface PageLayoutState {
  page: PageLayoutId;
  /** True once someone arranged the page (hid, moved or resized a block). */
  customized: boolean;
  /** The number of columns of the page; a block that spans them all is full width. */
  columns: number;
  /** The blocks the page shows, in order. */
  blocks: PageBlockState[];
  /** The blocks it can show and does not. */
  hidden: PageBlockState[];
  /** What is stored, or null when nobody arranged the page. */
  saved: SavedPageLayout | null;
}

/** One change as a caller sends it: blocks named by id or by name. */
export interface PageLayoutChange {
  action: PageLayoutAction['action'];
  block: string;
  span?: number;
  before?: string;
  after?: string;
  position?: 'first' | 'last';
}

/**
 * The layout of the dashboard pages, for the dashboard, the CLI and the MCP
 * server alike. The rules live in manifest-shared (`resolvePageLayout`,
 * `parsePageLayout`, `applyPageLayoutAction`).
 */
@Injectable()
export class PageLayoutsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The layout of a page. An account without a tenant has no key yet: default layout. */
  async get(tenantId: string | null, page: PageLayoutId): Promise<PageLayoutState> {
    if (!tenantId) return this.state(page, null);
    return this.state(page, await this.saved(this.dataSource.manager, tenantId, page));
  }

  /**
   * Saves a whole layout (the dashboard's Save) and answers it. It waits its
   * turn like a change does, so a change that already read the former layout
   * cannot write it back over this one.
   */
  async replace(tenantId: string, page: PageLayoutId, body: unknown): Promise<PageLayoutState> {
    const parsed = parsePageLayout(PAGE_LAYOUT_DEFINITIONS[page], body);
    if (parsed.error !== undefined) throw new BadRequestException(parsed.error);
    return this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId, page);
      await this.write(manager, tenantId, page, parsed.saved);
      return this.state(page, parsed.saved);
    });
  }

  /**
   * Applies one change and answers the new layout. The row is read and written
   * under a lock, so two changes made at once (the dashboard and an agent) both
   * hold. A change that leaves the layout as it is writes nothing.
   */
  async apply(
    tenantId: string,
    page: PageLayoutId,
    change: PageLayoutChange,
  ): Promise<PageLayoutState> {
    const action = this.action(page, change);
    return this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId, page);
      const saved = await this.saved(manager, tenantId, page);
      const result = applyPageLayoutAction(PAGE_LAYOUT_DEFINITIONS[page], saved, action);
      if (result.error !== undefined) throw new BadRequestException(result.error);
      if (!result.changed) return this.state(page, saved);
      await this.write(manager, tenantId, page, result.saved);
      return this.state(page, result.saved);
    });
  }

  /**
   * Back to the layout of a page nobody arranged. It waits its turn like a
   * change does: one that already read the arrangement would write it back.
   */
  async reset(tenantId: string | null, page: PageLayoutId): Promise<PageLayoutState> {
    if (tenantId) {
      await this.dataSource.transaction(async (manager) => {
        await this.lock(manager, tenantId, page);
        await manager.delete(PageLayout, { tenant_id: tenantId, page });
      });
    }
    return this.get(tenantId, page);
  }

  private async lock(manager: EntityManager, tenantId: string, page: PageLayoutId): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `page_layout:${tenantId}:${page}`,
    ]);
  }

  private async write(
    manager: EntityManager,
    tenantId: string,
    page: PageLayoutId,
    saved: SavedPageLayout,
  ): Promise<void> {
    await manager.upsert(
      PageLayout,
      {
        tenant_id: tenantId,
        page,
        blocks: saved.blocks,
        hidden: saved.hidden,
        updated_at: sqlNow(),
      },
      ['tenant_id', 'page'],
    );
  }

  /** The change with every block it names turned into a block id. */
  private action(page: PageLayoutId, change: PageLayoutChange): PageLayoutAction {
    const definition = PAGE_LAYOUT_DEFINITIONS[page];
    const block = (ref: string): string => {
      const [id] = matchPageBlockRef(definition, ref);
      if (id !== undefined) return id;
      const known = definition.blocks.map((entry) => entry.id).join(', ');
      throw new BadRequestException(
        `There is no block "${ref}" on the ${page} page. Its blocks: ${known}.`,
      );
    };
    const id = block(change.block);
    if (change.action === 'resize') {
      if (change.span === undefined) {
        throw new BadRequestException(
          `A resize needs a span: the width in columns out of ${PAGE_LAYOUT_COLUMNS}.`,
        );
      }
      return { action: 'resize', block: id, span: change.span };
    }
    if (change.action !== 'move') return { action: change.action, block: id };
    return {
      action: 'move',
      block: id,
      ...(change.before !== undefined ? { before: block(change.before) } : {}),
      ...(change.after !== undefined ? { after: block(change.after) } : {}),
      ...(change.position !== undefined ? { position: change.position } : {}),
    };
  }

  private state(page: PageLayoutId, saved: SavedPageLayout | null): PageLayoutState {
    const definition = PAGE_LAYOUT_DEFINITIONS[page];
    const resolved = resolvePageLayout(definition, saved);
    const withLabel = (block: PageBlock): PageBlockState => ({
      id: block.id,
      label: pageBlockLabel(definition, block.id),
      span: block.span,
    });
    return {
      page,
      customized: saved !== null,
      columns: PAGE_LAYOUT_COLUMNS,
      blocks: resolved.blocks.map(withLabel),
      hidden: resolved.hidden.map(withLabel),
      saved,
    };
  }

  private async saved(
    manager: EntityManager,
    tenantId: string,
    page: PageLayoutId,
  ): Promise<SavedPageLayout | null> {
    const row = await manager.findOne(PageLayout, { where: { tenant_id: tenantId, page } });
    return row ? { blocks: row.blocks, hidden: row.hidden } : null;
  }
}
