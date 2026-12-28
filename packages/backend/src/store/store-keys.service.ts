import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isModelAllowed, type ModelItem, type ModelKey } from 'manifest-shared';
import { In, Repository } from 'typeorm';
import { addTenantFilter } from '../analytics/services/query-helpers';
import { AgentEnabledProvider } from '../entities/agent-enabled-provider.entity';
import { AgentMessage } from '../entities/agent-message.entity';
import type { RoutedAgent } from '../routing/routing-core/route-usages';
import { RouteUsagesService } from '../routing/routing-core/route-usages.service';
import { modelIdLookup } from './model-id-lookup';
import { StoreCatalogService } from './store-catalog.service';
import { STORE_USAGE_DAYS } from './store-usage.service';

interface NamedRow {
  agent_id: string;
  provider: string;
  model: string;
  requests: string;
  last_at: Date;
}

/** The keys of an account seen from one model: which use it, and which can. */
@Injectable()
export class StoreKeysService {
  constructor(
    private readonly catalog: StoreCatalogService,
    private readonly routes: RouteUsagesService,
    @InjectRepository(AgentEnabledProvider)
    private readonly access: Repository<AgentEnabledProvider>,
    @InjectRepository(AgentMessage) private readonly attempts: Repository<AgentMessage>,
  ) {}

  /** Every key of the account, or null when the store has no such model. */
  async listKeys(tenantId: string | null, modelId: string): Promise<ModelKey[] | null> {
    const models = await this.catalog.listModels(tenantId);
    const item = models.find((model) => model.id === modelId);
    if (!item) return null;
    if (!tenantId) return [];

    const idOf = modelIdLookup(models);
    const [{ agents, usages }, enabled, named] = await Promise.all([
      this.routes.load(tenantId),
      this.enabledConnections(item),
      this.listNamed(tenantId),
    ]);
    const isThisModel = (row: { provider: string; model: string }) =>
      idOf(row.provider, row.model) === modelId;

    return [...agents.values()].map((agent) => {
      const calls = named.filter((row) => row.agent_id === agent.id && isThisModel(row));
      return {
        name: agent.name,
        display_name: agent.display_name?.trim() || agent.name,
        platform: agent.agent_platform,
        can_use: canUse(agent, item, enabled.get(agent.id)),
        limited: agent.allowed_models !== null,
        routes: usages
          .filter((usage) => usage.agentId === agent.id && isThisModel(usage.route))
          .map(({ where, whereName, role, position, live, route }) => ({
            where,
            where_name: whereName,
            role,
            position,
            live,
            route,
          })),
        named:
          calls.length > 0
            ? {
                requests: calls.reduce((total, row) => total + Number(row.requests), 0),
                last_at: new Date(
                  Math.max(...calls.map((row) => row.last_at.getTime())),
                ).toISOString(),
              }
            : null,
      };
    });
  }

  /** For each key, the connections it may use among the ones that serve the model. */
  private async enabledConnections(item: ModelItem): Promise<Map<string, Set<string>>> {
    const serving = item.offers.flatMap((offer) => offer.connections.map(({ id }) => id));
    const rows = serving.length
      ? await this.access.find({ where: { tenant_provider_id: In(serving) } })
      : [];
    const byAgent = new Map<string, Set<string>>();
    for (const { agent_id, tenant_provider_id } of rows) {
      byAgent.set(agent_id, (byAgent.get(agent_id) ?? new Set()).add(tenant_provider_id));
    }
    return byAgent;
  }

  /** The models that requests asked for by name: `direct` is the tier the proxy records then. */
  private listNamed(tenantId: string): Promise<NamedRow[]> {
    const query = this.attempts
      .createQueryBuilder('at')
      .select('at.agent_id', 'agent_id')
      .addSelect('at.provider', 'provider')
      .addSelect('at.model', 'model')
      .addSelect('COUNT(DISTINCT COALESCE(at.request_id, at.id))', 'requests')
      .addSelect('MAX(at.timestamp)', 'last_at')
      .where(`at.timestamp >= NOW() - INTERVAL '${STORE_USAGE_DAYS} days'`)
      .andWhere("at.routing_tier = 'direct'")
      .andWhere('at.provider IS NOT NULL AND at.model IS NOT NULL')
      .groupBy('at.agent_id')
      .addGroupBy('at.provider')
      .addGroupBy('at.model');
    addTenantFilter(query, tenantId);
    return query.getRawMany<NamedRow>();
  }
}

function canUse(agent: RoutedAgent, item: ModelItem, enabled: Set<string> | undefined): boolean {
  return item.offers.some(
    (offer) =>
      offer.connections.some(({ id, active }) => active && enabled?.has(id)) &&
      isModelAllowed(agent.allowed_models, {
        provider: offer.provider,
        authType: offer.auth_type,
        model: offer.model,
      }),
  );
}
