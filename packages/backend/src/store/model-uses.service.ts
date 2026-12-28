import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type {
  AllowedModel,
  ModelItem,
  ModelRoute,
  ModelUse,
  ModelUses,
  ReplacementChoice,
  StoreOffer,
} from 'manifest-shared';
import { In, Repository } from 'typeorm';
import { normalizeProviderModel } from '../common/utils/anthropic-model-id';
import { AgentEnabledProvider } from '../entities/agent-enabled-provider.entity';
import { AgentMessage } from '../entities/agent-message.entity';
import { AgentModelParams } from '../entities/agent-model-params.entity';
import { ModelRedirect } from '../entities/model-redirect.entity';
import { isRouteInLimit } from '../routing/routing-core/model-access';
import { isRedirectFrom, redirectName } from '../routing/routing-core/model-redirects.service';
import { RouteUsagesService } from '../routing/routing-core/route-usages.service';
import { modelIdLookup } from './model-id-lookup';
import { listNamedModels, type NamedModel } from './named-models';
import { StoreCatalogService } from './store-catalog.service';

export interface AccountUses extends ModelUses {
  /** The keys by name. */
  agentIds: Map<string, string>;
}

/** Everything that depends on a model in an account, and what can take its place. */
@Injectable()
export class ModelUsesService {
  constructor(
    private readonly catalog: StoreCatalogService,
    private readonly routes: RouteUsagesService,
    @InjectRepository(AgentEnabledProvider)
    private readonly access: Repository<AgentEnabledProvider>,
    @InjectRepository(AgentMessage) private readonly attempts: Repository<AgentMessage>,
    @InjectRepository(AgentModelParams) private readonly params: Repository<AgentModelParams>,
    @InjectRepository(ModelRedirect) private readonly redirects: Repository<ModelRedirect>,
  ) {}

  /** The uses of one model of the store, of one key, or every use. */
  async read(
    tenantId: string | null,
    only: { model?: string; agent?: string },
  ): Promise<ModelUses> {
    if (!tenantId) return { uses: [], keys: [], choices: [] };
    const { uses, keys, choices } = await this.load(tenantId);
    return {
      uses: uses.filter(
        (use) =>
          (!only.model || use.item_id === only.model) && (!only.agent || use.key === only.agent),
      ),
      keys,
      choices,
    };
  }

  async load(tenantId: string): Promise<AccountUses> {
    const [items, { agents, usages }, named, redirects] = await Promise.all([
      this.catalog.listModels(tenantId),
      this.routes.load(tenantId),
      listNamedModels(this.attempts, tenantId),
      this.redirects.find({ where: { tenant_id: tenantId }, order: { from_model: 'ASC' } }),
    ]);
    const agentIds = [...agents.keys()];
    const [enabled, params] = agentIds.length
      ? await Promise.all([
          this.access.find({ where: { agent_id: In(agentIds) } }),
          this.params.find({ where: { agent_id: In(agentIds) } }),
        ])
      : [[], []];
    const choices = replacementChoices(items);
    const idOf = modelIdLookup(items);
    const nameOf = new Map(items.map((item) => [item.id, item.name]));
    const describe = (agentId: string, route: ModelRoute) => {
      const itemId = idOf(route.provider, route.model);
      return {
        key: agents.get(agentId)!.name,
        route,
        listed: listedModel(choices, route),
        item_id: itemId,
        name: nameOf.get(itemId) ?? route.model,
      };
    };

    const uses: ModelUse[] = [
      ...usages.map(({ agentId, where, whereName, role, position, live, route, scopeKey }) => ({
        ...describe(agentId, route),
        where,
        where_name: whereName,
        role,
        position,
        live,
        requests: null,
        has_params: params.some(
          (row) =>
            row.agent_id === agentId &&
            row.scope_key === scopeKey &&
            row.auth_type === route.authType &&
            row.model_name === route.model &&
            row.provider.toLowerCase() === route.provider.toLowerCase() &&
            Object.keys(row.params).length > 0,
        ),
      })),
      ...redirects
        .filter((row) => agents.has(row.agent_id))
        .map((row) => ({
          ...describe(row.agent_id, row.to_route),
          where: 'redirect' as const,
          where_name: redirectName(row),
          role: 'primary' as const,
          position: 0,
          live: true,
          requests: null,
          has_params: false,
        })),
      ...byName(named)
        .filter(
          (row) =>
            agents.has(row.agent_id) &&
            !redirects.some((to) => to.agent_id === row.agent_id && isRedirectFrom(to, row)),
        )
        .map((row) => ({
          ...describe(row.agent_id, {
            provider: row.provider,
            authType: row.auth_type ?? 'api_key',
            model: row.model,
          }),
          where: 'named' as const,
          where_name: row.model,
          role: 'primary' as const,
          position: 0,
          live: true,
          requests: Number(row.requests),
          has_params: false,
        })),
    ];
    return {
      uses,
      keys: [...agents.values()].map((agent) => ({
        name: agent.name,
        display_name: agent.display_name?.trim() || agent.name,
        platform: agent.agent_platform,
        allowed: agent.allowed_models,
        connections: enabled
          .filter((row) => row.agent_id === agent.id)
          .map((row) => row.tenant_provider_id),
      })),
      choices,
      agentIds: new Map([...agents.values()].map((agent) => [agent.name, agent.id])),
    };
  }
}

/** One line per key and model, whatever paid for the requests: the code only writes the name. */
function byName(rows: readonly NamedModel[]): NamedModel[] {
  const lines = new Map<string, NamedModel>();
  for (const row of rows) {
    const id = JSON.stringify([row.agent_id, row.provider, row.model]);
    const line = lines.get(id);
    // The first one is the way that served the most requests.
    lines.set(
      id,
      line ? { ...line, requests: String(Number(line.requests) + Number(row.requests)) } : row,
    );
  }
  return [...lines.values()];
}

/** The model of a route under the ids the account lists it by. */
function listedModel(choices: readonly ReplacementChoice[], route: ModelRoute): AllowedModel {
  const { provider, authType, model } = choices.find((choice) =>
    isRouteInLimit([choice], route),
  ) ?? {
    ...route,
    model: normalizeProviderModel(route.provider, route.model),
  };
  return { provider, authType, model };
}

/** Every model the account can be served, one line per provider and way to pay. */
export function replacementChoices(items: readonly ModelItem[]): ReplacementChoice[] {
  return items.flatMap((item) => {
    const elsewhere = item.offers.map(offerPrice).filter((price) => price !== null);
    const cheapest = elsewhere.length > 0 ? Math.min(...elsewhere) : null;
    return item.offers
      .filter((offer) => offer.connections.length > 0)
      .map((offer) => ({
        provider: offer.provider,
        authType: offer.auth_type,
        model: offer.model,
        item_id: item.id,
        name: item.name,
        provider_name: offer.provider_name,
        connections: offer.connections.filter(({ active }) => active).map(({ id }) => id),
        context_window: offer.context_window ?? item.context_window,
        features: item.features,
        output_modalities: item.output_modalities,
        input_price: offer.input_price,
        output_price: offer.output_price,
        compare_price: offerPrice(offer) ?? cheapest,
      }));
  });
}

function offerPrice({ auth_type, input_price, output_price }: StoreOffer): number | null {
  if (auth_type !== 'api_key' || input_price === null || output_price === null) return null;
  return input_price + output_price;
}
