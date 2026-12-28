import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  applySelectionChange,
  type ModelSelection,
  type ModelSelectionChange,
} from 'manifest-shared';
import { DataSource } from 'typeorm';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { ProviderService } from '../routing/routing-core/provider.service';

export interface ConnectionSelectionChange extends ModelSelectionChange {
  connection_id: string;
}

/** Which models of its connections an account uses. */
@Injectable()
export class ModelSelectionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly discovery: ModelDiscoveryService,
    private readonly providers: ProviderService,
  ) {}

  /**
   * Applies every change, or none. Each connection row is locked while it
   * changes, so two people who each add a model both keep theirs.
   */
  async apply(tenantId: string, changes: readonly ConnectionSelectionChange[]): Promise<void> {
    const listed = new Map(
      (await this.discovery.listConnectionModels(tenantId)).map(({ connection, models }) => [
        connection.id,
        models.map((model) => model.id),
      ]),
    );
    // One order for everyone: two saves can wait for each other, never forever.
    const ordered = [...changes].sort((a, b) => (a.connection_id < b.connection_id ? -1 : 1));
    await this.dataSource.transaction(async (manager) => {
      for (const { connection_id: id, ...change } of ordered) {
        const row = await manager.findOne(TenantProvider, {
          where: { id, tenant_id: tenantId, is_active: true },
          lock: { mode: 'pessimistic_write' },
        });
        const models = listed.get(id);
        if (!models || !row) throw new NotFoundException(`Connection not found: ${id}`);
        const next = nextSelection(row, models, change);
        await manager.query(
          `UPDATE "tenant_providers" SET "model_selection" = $1::jsonb WHERE "id" = $2`,
          [next && JSON.stringify(next), id],
        );
      }
    });
    await this.providers.recalculateTiersForTenant(tenantId);
  }
}

function nextSelection(
  row: TenantProvider,
  listed: readonly string[],
  change: ModelSelectionChange,
): ModelSelection | null {
  // A model the provider no longer lists can still be turned off.
  const known = new Set([...listed, ...(row.model_selection?.models ?? [])]);
  const unknown = [
    ...(change.models ?? []),
    ...(change.activate ?? []),
    ...(change.deactivate ?? []),
  ].filter((model) => !known.has(model));
  if (unknown.length > 0) {
    throw new BadRequestException(
      `The connection "${row.label}" (${row.provider}) does not list: ${unknown.join(', ')}`,
    );
  }
  return applySelectionChange(row.model_selection, listed, change);
}
