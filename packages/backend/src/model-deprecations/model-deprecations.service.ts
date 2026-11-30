import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Agent } from '../entities/agent.entity';
import { HeaderTier } from '../entities/header-tier.entity';
import { SpecificityAssignment } from '../entities/specificity-assignment.entity';
import { TierAssignment } from '../entities/tier-assignment.entity';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { ModelDeprecationCatalogService } from './model-deprecation-catalog.service';
import type {
  ModelDeprecation,
  ModelDeprecationItem,
  RoutedModelDeprecation,
  TenantModelDeprecations,
} from './model-deprecation.types';
import {
  headerTierUsages,
  specificityUsages,
  tierUsages,
  type RoutedAgent,
  type RouteUsage,
} from './route-usages';

interface TenantRouting {
  agents: Map<string, RoutedAgent>;
  usages: RouteUsage[];
}

const NO_ROUTING: TenantRouting = { agents: new Map(), usages: [] };

/**
 * The deprecations that matter to one tenant: every deprecated model its
 * agents route to or could pick. The dashboard reads it today; it is the one
 * place the CLI and the MCP server should call if they expose it later.
 */
@Injectable()
export class ModelDeprecationsService {
  constructor(
    @InjectRepository(Agent) private readonly agentRepo: Repository<Agent>,
    @InjectRepository(TierAssignment) private readonly tierRepo: Repository<TierAssignment>,
    @InjectRepository(SpecificityAssignment)
    private readonly specificityRepo: Repository<SpecificityAssignment>,
    @InjectRepository(HeaderTier) private readonly headerTierRepo: Repository<HeaderTier>,
    private readonly discovery: ModelDiscoveryService,
    private readonly catalog: ModelDeprecationCatalogService,
  ) {}

  async getForTenant(tenantId: string | null): Promise<TenantModelDeprecations> {
    // No tenant yet, or no catalogue loaded: nothing to say, and no query to run.
    if (!tenantId || !this.catalog.hasData()) return { items: [], routed: [] };

    const [routing, available] = await Promise.all([
      this.loadRouting(tenantId),
      this.discovery.getModelsForAgent(tenantId),
    ]);
    const lookup = this.memoizedLookup(new Date());
    const items = new Map<string, ModelDeprecationItem>();
    const collect = (provider: string, model: string): ModelDeprecationItem | null => {
      const deprecation = lookup(provider, model);
      if (!deprecation) return null;
      const item = { provider, model, ...deprecation };
      if (!items.has(pairKey(provider, model))) items.set(pairKey(provider, model), item);
      return item;
    };

    const routed: RoutedModelDeprecation[] = [];
    for (const usage of routing.usages) {
      const item = collect(usage.provider, usage.model);
      const agent = routing.agents.get(usage.agentId);
      if (item && agent && usage.live) routed.push(toRouted(item, usage, agent));
    }
    for (const model of available) collect(model.provider, model.id);
    return { items: [...items.values()], routed };
  }

  /**
   * Every routing rule of the tenant's agents. The agent query is the tenant
   * boundary: the three rule queries only ever see ids it returned.
   */
  private async loadRouting(tenantId: string): Promise<TenantRouting> {
    const rows = await this.agentRepo.find({
      where: { tenant_id: tenantId, deleted_at: IsNull(), is_playground: false },
      select: ['id', 'name', 'display_name', 'complexity_routing_enabled'],
      order: { name: 'ASC' },
    });
    if (rows.length === 0) return NO_ROUTING;

    const agents = new Map<string, RoutedAgent>(rows.map((row) => [row.id, row]));
    const agentIds = [...agents.keys()];
    const [tiers, specificity, headerTiers] = await Promise.all([
      this.tierRepo.find({ where: { agent_id: In(agentIds) } }),
      this.specificityRepo.find({ where: { agent_id: In(agentIds) } }),
      this.headerTierRepo.find({
        where: { tenant_id: tenantId, agent_id: In(agentIds) },
        order: { sort_order: 'ASC' },
      }),
    ]);
    const usages = [
      ...tierUsages(tiers, agents),
      ...specificityUsages(specificity, agents),
      ...headerTierUsages(headerTiers),
    ];
    const agentRank = new Map(agentIds.map((id, index) => [id, index]));
    const rank = (usage: RouteUsage) => agentRank.get(usage.agentId) ?? agentIds.length;
    usages.sort((a, b) => rank(a) - rank(b));
    return { agents, usages };
  }

  /** One catalogue lookup per distinct (provider, model), all against the same instant. */
  private memoizedLookup(now: Date): (provider: string, model: string) => ModelDeprecation | null {
    const seen = new Map<string, ModelDeprecation | null>();
    return (provider, model) => {
      const key = pairKey(provider, model);
      if (!seen.has(key)) seen.set(key, this.catalog.find(provider, model, now));
      return seen.get(key) ?? null;
    };
  }
}

function pairKey(provider: string, model: string): string {
  return `${provider.toLowerCase()}\n${model}`;
}

function toRouted(
  item: ModelDeprecationItem,
  usage: RouteUsage,
  agent: RoutedAgent,
): RoutedModelDeprecation {
  return {
    agent: agent.name,
    agent_display_name: agent.display_name?.trim() || agent.name,
    where: usage.where,
    where_name: usage.whereName,
    role: usage.role,
    ...item,
  };
}
