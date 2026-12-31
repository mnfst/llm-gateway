import { Injectable } from '@nestjs/common';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import { ModelDeprecationCatalogService } from './model-deprecation-catalog.service';
import type {
  ModelDeprecation,
  ModelDeprecationItem,
  RoutedModelDeprecation,
  TenantModelDeprecations,
} from './model-deprecation.types';
import type { RoutedAgent, RouteUsage } from '../routing/routing-core/route-usages';
import { RouteUsagesService } from '../routing/routing-core/route-usages.service';

/**
 * The deprecations that matter to one tenant: every deprecated model its
 * agents route to or could pick. The dashboard reads it today; it is the one
 * place the CLI and the MCP server should call if they expose it later.
 */
@Injectable()
export class ModelDeprecationsService {
  constructor(
    private readonly routeUsages: RouteUsagesService,
    private readonly discovery: ModelDiscoveryService,
    private readonly catalog: ModelDeprecationCatalogService,
  ) {}

  async getForTenant(tenantId: string | null): Promise<TenantModelDeprecations> {
    // No tenant yet, or no catalogue loaded: nothing to say, and no query to run.
    if (!tenantId || !this.catalog.hasData()) return { items: [], routed: [] };

    const [routing, available] = await Promise.all([
      this.routeUsages.load(tenantId),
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
      const item = collect(usage.route.provider, usage.route.model);
      const agent = routing.agents.get(usage.agentId);
      if (item && agent && usage.live) routed.push(toRouted(item, usage, agent));
    }
    for (const model of available) collect(model.provider, model.id);
    return { items: [...items.values()], routed };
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
