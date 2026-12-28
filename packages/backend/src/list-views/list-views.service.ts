import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  LIST_VIEW_DEFINITIONS,
  applyListViewAction,
  availableColumnIds,
  defaultColumnLabel,
  matchColumnRef,
  resolveListView,
  type ListViewAction,
  type ListViewColumn,
  type ListViewContext,
  type ListViewDefinition,
  type ListViewId,
  type SavedListView,
} from 'manifest-shared';
import { ListView } from '../entities/list-view.entity';
import { sqlNow } from '../common/utils/postgres-sql';

/** A column of a view as every surface reads it: its id and the heading it shows. */
export interface ListViewColumnState {
  id: string;
  label: string;
}

export interface ListViewState {
  list: ListViewId;
  /** True once someone arranged the list (hid, moved or renamed a column). */
  customized: boolean;
  /** The columns the list shows, in order. */
  columns: ListViewColumnState[];
  /** The columns it can show and does not. */
  hidden: ListViewColumnState[];
  /** What is stored, for the dashboard, which works the view out itself as keys change. */
  saved: SavedListView | null;
}

/** One change as a caller sends it: columns named by id, tag name or heading. */
export interface ListViewChange {
  action: ListViewAction['action'];
  column: string;
  label?: string;
  before?: string;
  after?: string;
  position?: 'first' | 'last';
}

interface ContextRow {
  key_names: string[];
  tenant_names: string[];
  has_platform: boolean;
}

/**
 * The columns of the dashboard lists, for the dashboard, the CLI and the MCP
 * server alike. Every tag name in use is a column unless the tenant hid it; the
 * rules live in manifest-shared (`resolveListView`, `applyListViewAction`).
 */
@Injectable()
export class ListViewsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The view of a list. An account without a tenant has no key yet: default columns. */
  async get(tenantId: string | null, list: ListViewId): Promise<ListViewState> {
    if (!tenantId) return this.state(list, { tagNames: [], hasPlatform: false }, null);
    const manager = this.dataSource.manager;
    const [context, saved] = await Promise.all([
      this.context(manager, tenantId, list),
      this.saved(manager, tenantId, list),
    ]);
    return this.state(list, context, saved);
  }

  /**
   * Applies one change and answers the new view. The row is read and written
   * under a lock, so two changes made at once (the dashboard and an agent) both
   * hold. A change that leaves the view as it is writes nothing.
   */
  async apply(tenantId: string, list: ListViewId, change: ListViewChange): Promise<ListViewState> {
    const definition = LIST_VIEW_DEFINITIONS[list];
    return this.dataSource.transaction(async (manager) => {
      await this.lock(manager, tenantId, list);
      const context = await this.context(manager, tenantId, list);
      const saved = await this.saved(manager, tenantId, list);
      const result = applyListViewAction(
        definition,
        context,
        saved,
        this.action(list, definition, context, saved, change),
      );
      if (result.error !== undefined) throw new BadRequestException(result.error);
      if (!result.changed) return this.state(list, context, saved);
      await manager.upsert(
        ListView,
        {
          tenant_id: tenantId,
          list,
          columns: result.saved.columns,
          hidden: result.saved.hidden,
          updated_at: sqlNow(),
        },
        ['tenant_id', 'list'],
      );
      return this.state(list, context, result.saved);
    });
  }

  /**
   * Back to the columns of a list nobody arranged. It waits its turn like a
   * change does: one that already read the arrangement would write it back.
   */
  async reset(tenantId: string | null, list: ListViewId): Promise<ListViewState> {
    if (tenantId) {
      await this.dataSource.transaction(async (manager) => {
        await this.lock(manager, tenantId, list);
        await manager.delete(ListView, { tenant_id: tenantId, list });
      });
    }
    return this.get(tenantId, list);
  }

  private async lock(manager: EntityManager, tenantId: string, list: ListViewId): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `list_view:${tenantId}:${list}`,
    ]);
  }

  /** The change with every column it names turned into a column id. */
  private action(
    list: ListViewId,
    definition: ListViewDefinition,
    context: ListViewContext,
    saved: SavedListView | null,
    change: ListViewChange,
  ): ListViewAction {
    const column = (ref: string): string => {
      const matches = matchColumnRef(definition, context, ref, saved);
      if (matches.length === 1) return matches[0]!;
      if (matches.length > 1) {
        throw new BadRequestException(
          `Several columns of the ${list} list answer to "${ref}": ${matches.join(', ')}. Name one by its id.`,
        );
      }
      const known = availableColumnIds(definition, context).join(', ');
      throw new BadRequestException(
        `There is no column "${ref}" in the ${list} list. Its columns: ${known}.`,
      );
    };
    const id = column(change.column);
    if (change.action === 'rename')
      return { action: 'rename', column: id, label: change.label ?? '' };
    if (change.action !== 'move') return { action: change.action, column: id };
    return {
      action: 'move',
      column: id,
      ...(change.before !== undefined ? { before: column(change.before) } : {}),
      ...(change.after !== undefined ? { after: column(change.after) } : {}),
      ...(change.position !== undefined ? { position: change.position } : {}),
    };
  }

  private state(
    list: ListViewId,
    context: ListViewContext,
    saved: SavedListView | null,
  ): ListViewState {
    const definition = LIST_VIEW_DEFINITIONS[list];
    const resolved = resolveListView(definition, context, saved);
    const withLabel = (column: ListViewColumn): ListViewColumnState => ({
      id: column.id,
      label: column.label ?? defaultColumnLabel(column.id, definition),
    });
    return {
      list,
      customized: saved !== null,
      columns: resolved.columns.map(withLabel),
      hidden: resolved.hidden.map(withLabel),
      saved,
    };
  }

  private async saved(
    manager: EntityManager,
    tenantId: string,
    list: ListViewId,
  ): Promise<SavedListView | null> {
    const row = await manager.findOne(ListView, { where: { tenant_id: tenantId, list } });
    return row ? { columns: row.columns, hidden: row.hidden } : null;
  }

  /**
   * The columns the tenant's data offers. The Keys list has one per tag name a
   * live key carries; the Requests log also has the names only past requests
   * or tag limits hold (`tenant_tags`), since its rows still carry them.
   */
  private async context(
    manager: EntityManager,
    tenantId: string,
    list: ListViewId,
  ): Promise<ListViewContext> {
    // Models carry no tags and no platform: their list has its built-in columns only.
    if (list === 'models') return { tagNames: [], hasPlatform: false };
    const [row]: ContextRow[] = await manager.query(
      `SELECT
         ARRAY(
           SELECT DISTINCT k.name
           FROM "agents" a, jsonb_object_keys(a."tags") AS k(name)
           WHERE a."tenant_id" = $1 AND a."deleted_at" IS NULL AND a."is_playground" = false
         ) AS key_names,
         ARRAY(SELECT DISTINCT "name" FROM "tenant_tags" WHERE "tenant_id" = $1) AS tenant_names,
         EXISTS(
           SELECT 1 FROM "agents" a
           WHERE a."tenant_id" = $1 AND a."deleted_at" IS NULL AND a."is_playground" = false
             AND a."agent_platform" IS NOT NULL
         ) AS has_platform`,
      [tenantId],
    );
    return {
      tagNames: list === 'keys' ? row!.key_names : [...row!.key_names, ...row!.tenant_names],
      hasPlatform: row!.has_platform,
    };
  }
}
