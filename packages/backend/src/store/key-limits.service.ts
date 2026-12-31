import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  allowedModelKey,
  applyKeyLimitChange,
  isModelSelected,
  type AllowedModel,
  type KeyLimitChange,
  type KeyLimits,
  type KeyModel,
  type ModelFix,
  type ModelsReplaced,
  withKeyLimits,
} from 'manifest-shared';
import { DataSource } from 'typeorm';
import { AgentListCacheService } from '../common/services/agent-list-cache.service';
import { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import { Agent } from '../entities/agent.entity';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { RouteUsagesService } from '../routing/routing-core/route-usages.service';
import { RoutingCacheService } from '../routing/routing-core/routing-cache.service';
import { ModelImpactService, type Settled } from './model-impact.service';

/** Which models each key may use, among the ones of the account. */
@Injectable()
export class KeyLimitsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly discovery: ModelDiscoveryService,
    private readonly routes: RouteUsagesService,
    private readonly routingCache: RoutingCacheService,
    private readonly agentListCache: AgentListCacheService,
    private readonly eventBus: IngestEventBusService,
    private readonly impact: ModelImpactService,
  ) {}

  /** The limits of these keys, and the models to choose from. No name reads every key. */
  async read(tenantId: string | null, names: readonly string[] = []): Promise<KeyLimits> {
    if (!tenantId) {
      assertFound(names, []);
      return { keys: [], models: [] };
    }
    const [{ agents, usages }, listed] = await Promise.all([
      this.routes.load(tenantId),
      this.listModels(tenantId),
    ]);
    const all = [...agents.values()];
    assertFound(
      names,
      all.map((agent) => agent.name),
    );
    const read = names.length > 0 ? all.filter((agent) => names.includes(agent.name)) : all;
    const keys = read.map((agent) => ({
      name: agent.name,
      display_name: agent.display_name?.trim() || agent.name,
      allowed: agent.allowed_models,
      routed: unique(
        usages
          .filter((usage) => usage.agentId === agent.id && usage.live)
          .map(({ route: { provider, authType, model } }) => ({ provider, authType, model })),
      ),
    }));
    const models = new Map(listed.map((model) => [allowedModelKey(model), model]));
    // A model the account lost stays in the limits that name it, shown as off.
    for (const entry of keys.flatMap((key) => key.allowed ?? [])) {
      const id = allowedModelKey(entry);
      if (!models.has(id)) models.set(id, { ...entry, name: entry.model, active: false });
    }
    return { keys, models: [...models.values()] };
  }

  /**
   * Changes the limit of every listed key, or of none. The keys are locked
   * while they change, so two people who each add a model both keep theirs.
   */
  async apply(
    tenantId: string | null,
    names: readonly string[],
    change: KeyLimitChange,
    userId?: string | null,
    fix: ModelFix = {},
  ): Promise<{ updated: number } & ModelsReplaced> {
    if (change.models === undefined && !change.add?.length && !change.remove?.length) {
      throw new BadRequestException('Send "models", or "add" and "remove".');
    }
    if (!tenantId) throw notFound([...names]);
    const listed = await this.listModels(tenantId);
    const active = listed.filter((model) => model.active);
    const known = new Set(listed.map(allowedModelKey));
    const narrows =
      change.models !== null && (change.models !== undefined || !!change.remove?.length);
    let settled: Settled = { changes: [], undo: null, agentIds: [] };
    const agents = await this.dataSource.transaction(async (manager) => {
      const account = narrows ? await this.impact.load(manager, tenantId) : null;
      const rows = await manager
        .getRepository(Agent)
        .createQueryBuilder('a')
        .setLock('pessimistic_write')
        .where('a.tenant_id = :tenantId', { tenantId })
        .andWhere('a.name IN (:...names)', { names })
        .andWhere('a.deleted_at IS NULL')
        .andWhere('a.is_playground = false')
        // One order for everyone: two batches over the same keys queue, never deadlock.
        .orderBy('a.id')
        .getMany();
      assertFound(
        names,
        rows.map((row) => row.name),
      );
      assertKnown(change, known, rows);
      const limits = new Map<string, AllowedModel[] | null>();
      for (const row of rows) {
        const next = applyKeyLimitChange(row.allowed_models, active, change);
        await manager.query(
          `UPDATE "agents" SET "allowed_models" = $1::jsonb, "updated_at" = NOW() WHERE "id" = $2`,
          [next && JSON.stringify(next), row.id],
        );
        limits.set(row.name, next);
      }
      if (account) {
        const after = withKeyLimits(account, limits);
        settled = await this.impact.settle(manager, tenantId, account, after, fix);
      }
      return rows;
    });
    for (const agent of agents) this.routingCache.invalidateAgent(agent.id);
    await this.agentListCache.invalidate(tenantId);
    this.eventBus.emit(tenantId, 'agent', userId);
    this.impact.changed(tenantId, settled, userId);
    return { updated: agents.length, changes: settled.changes, undo: settled.undo };
  }

  /** One line per provider, way to pay and model, whichever connections serve it. */
  private async listModels(tenantId: string): Promise<KeyModel[]> {
    const models = new Map<string, KeyModel>();
    for (const { connection, models: served } of await this.discovery.listConnectionModels(
      tenantId,
    )) {
      for (const { id, displayName, provider, authType } of served) {
        const entry = { provider, authType: authType ?? connection.auth_type, model: id };
        const key = allowedModelKey(entry);
        const active =
          isModelSelected(this.discovery.selectionOf(connection), id) || !!models.get(key)?.active;
        models.set(key, { ...entry, name: displayName || id, active });
      }
    }
    return [...models.values()];
  }
}

function unique(entries: AllowedModel[]): AllowedModel[] {
  return [...new Map(entries.map((entry) => [allowedModelKey(entry), entry])).values()];
}

function notFound(names: readonly string[]): NotFoundException {
  const listed = names.map((name) => `"${name}"`).join(', ');
  return new NotFoundException(`${names.length === 1 ? 'Key' : 'Keys'} ${listed} not found`);
}

function assertFound(names: readonly string[], found: readonly string[]): void {
  const missing = names.filter((name) => !found.includes(name));
  if (missing.length > 0) throw notFound(missing);
}

/** A model must be one of the account, or already in the limit of a key that changes. */
function assertKnown(
  { models, add, remove }: KeyLimitChange,
  listed: Set<string>,
  agents: readonly Agent[],
): void {
  const kept = new Set(
    agents.flatMap((agent) => (agent.allowed_models ?? []).map(allowedModelKey)),
  );
  const unknown = [...(models ?? []), ...(add ?? []), ...(remove ?? [])].filter((entry) => {
    const key = allowedModelKey(entry);
    return !listed.has(key) && !kept.has(key);
  });
  if (unknown.length > 0) {
    const names = unknown.map((e) => `${e.model} (${e.provider}, ${e.authType})`).join(', ');
    throw new BadRequestException(`No connection of the account lists: ${names}`);
  }
}
