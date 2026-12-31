import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { withoutConnection, type ModelFix, type ModelsReplaced } from 'manifest-shared';
import { DataSource, IsNull } from 'typeorm';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { ProviderService } from '../routing/routing-core/provider.service';
import { ModelImpactService } from './model-impact.service';

/**
 * Removes a connection the same way whatever it is: the last key of a
 * provider or one of several, a subscription, a local model or a custom
 * provider. Its credential is erased, no key reaches it, and its id and
 * history stay. The uses it served are replaced in the same transaction, or
 * the removal is refused (ModelImpactService).
 */
@Injectable()
export class ConnectionRemovalService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly providers: ProviderService,
    private readonly impact: ModelImpactService,
  ) {}

  async remove(
    tenantId: string,
    id: string,
    fix: ModelFix = {},
    userId?: string | null,
  ): Promise<ModelsReplaced> {
    const { connection, settled } = await this.dataSource.transaction(async (manager) => {
      const account = await this.impact.load(manager, tenantId);
      const row = await manager.findOne(TenantProvider, {
        where: { id, tenant_id: tenantId, removed_at: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException(`Connection not found: ${id}`);
      const done = await this.impact.settle(
        manager,
        tenantId,
        account,
        withoutConnection(account, id),
        fix,
      );
      await this.providers.removeConnection(tenantId, row, manager);
      return { connection: row, settled: done };
    });
    await this.providers.releaseLabel(tenantId, connection);
    await this.providers.recalculateTiersForTenant(tenantId);
    this.impact.changed(tenantId, settled, userId);
    return { changes: settled.changes, undo: settled.undo };
  }

  /** Deletes the history of a removed connection, and the connection with it. */
  async eraseHistory(tenantId: string, id: string): Promise<void> {
    const row = await this.dataSource.getRepository(TenantProvider).findOne({
      where: { id, tenant_id: tenantId },
    });
    if (!row) throw new NotFoundException(`Connection not found: ${id}`);
    if (!row.removed_at) {
      throw new BadRequestException('Remove the connection before erasing its history.');
    }
    await this.providers.eraseHistory(tenantId, row);
  }
}
