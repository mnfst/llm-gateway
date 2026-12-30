import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import type { AuthType, ModelRoute, ResponseMode } from 'manifest-shared';
import { DEFAULT_RESPONSE_MODE, DEFAULT_OUTPUT_MODALITY, type TierColor } from 'manifest-shared';
import { HeaderTier } from '../../entities/header-tier.entity';
import { ModelDiscoveryService } from '../../model-discovery/model-discovery.service';
import { RoutingCacheService } from '../routing-core/routing-cache.service';
import { explicitRoute, readFallbackRoutes } from '../routing-core/route-helpers';
import {
  describeUnresolvedFallback,
  describeUnresolvedModel,
  resolveFallbackRoutes,
  resolveModelRoute,
} from '../routing-core/resolve-model-route';
import { assertStreamableResponseMode } from '../routing-core/response-mode-guard';
import { WorkflowTierService, type TierWorkflowChange } from '../workflow/workflow-tier.service';
import { tierRef } from '../workflow/workflow-tier-sync';
import {
  assertNameAvailable,
  assertRuleAvailable,
  validateColor,
  validateEnabled,
  validateHeaderKey,
  validateHeaderValue,
  validateName,
} from './header-tier-validation';

export { RESERVED_HEADER_KEYS } from './reserved-header-keys';

export interface CreateHeaderTierInput {
  name: string;
  header_key: string;
  header_value: string;
  badge_color: TierColor;
  /**
   * Whether the tier routes requests from its creation (the default). False
   * creates the route only: the canvas does it for a route it places itself.
   */
  enabled?: boolean;
}

export interface UpdateHeaderTierInput {
  name?: string;
  header_key?: string;
  header_value?: string;
  badge_color?: TierColor;
}

@Injectable()
export class HeaderTierService {
  constructor(
    @InjectRepository(HeaderTier)
    private readonly repo: Repository<HeaderTier>,
    private readonly routingCache: RoutingCacheService,
    private readonly discoveryService: ModelDiscoveryService,
    private readonly workflowTiers: WorkflowTierService,
  ) {}

  async list(agentId: string): Promise<HeaderTier[]> {
    const cached = this.routingCache.getHeaderTiers(agentId);
    if (cached) return cached;
    const rows = await this.repo.find({
      where: { agent_id: agentId },
      order: { sort_order: 'ASC' },
    });
    this.routingCache.setHeaderTiers(agentId, rows);
    return rows;
  }

  async create(
    agentId: string,
    tenantId: string,
    input: CreateHeaderTierInput,
  ): Promise<HeaderTier> {
    const name = validateName(input.name);
    const headerKey = validateHeaderKey(input.header_key);
    const headerValue = validateHeaderValue(input.header_value);
    const badgeColor = validateColor(input.badge_color);
    const enabled = validateEnabled(input.enabled);

    const existing = await this.repo.find({ where: { agent_id: agentId } });
    assertNameAvailable(existing, name);
    assertRuleAvailable(existing, headerKey, headerValue);

    const nextOrder =
      existing.reduce((max, t) => (t.sort_order > max ? t.sort_order : max), -1) + 1;
    const now = new Date().toISOString();

    const record = Object.assign(new HeaderTier(), {
      id: randomUUID(),
      tenant_id: tenantId,
      agent_id: agentId,
      name,
      header_key: headerKey,
      header_value: headerValue,
      badge_color: badgeColor,
      sort_order: nextOrder,
      enabled,
      override_route: null,
      fallback_routes: null,
      output_modality: DEFAULT_OUTPUT_MODALITY,
      response_mode: DEFAULT_RESPONSE_MODE,
      created_at: now,
      updated_at: now,
    });
    // A tier that routes requests needs its branch in a saved workflow, whose
    // If steps decide: when it cannot be placed, nothing is created.
    const change: TierWorkflowChange | null = enabled
      ? { kind: 'add', tier: tierRef(record) }
      : null;
    await this.write(agentId, change, (repo) => repo.insert(record));
    this.routingCache.invalidateAgent(agentId);
    return record;
  }

  /**
   * Writes a tier row. When the change means something for the saved workflow
   * of the key, both are written in one transaction.
   */
  private async write(
    agentId: string,
    change: TierWorkflowChange | null,
    run: (repo: Repository<HeaderTier>) => Promise<unknown>,
  ): Promise<void> {
    if (!change) {
      await run(this.repo);
      return;
    }
    await this.workflowTiers.apply(agentId, change, (manager) =>
      run(manager.getRepository(HeaderTier)),
    );
  }

  async update(agentId: string, id: string, patch: UpdateHeaderTierInput): Promise<HeaderTier> {
    const row = await this.findOrThrow(agentId, id);
    const trigger = `${row.header_key}=${row.header_value}`;
    const siblings = (await this.repo.find({ where: { agent_id: agentId } })).filter(
      (t) => t.id !== id,
    );
    if (patch.name !== undefined) {
      const next = validateName(patch.name);
      assertNameAvailable(siblings, next);
      row.name = next;
    }
    if (patch.header_key !== undefined) {
      row.header_key = validateHeaderKey(patch.header_key);
    }
    if (patch.header_value !== undefined) {
      row.header_value = validateHeaderValue(patch.header_value);
    }
    if (patch.badge_color !== undefined) {
      row.badge_color = validateColor(patch.badge_color);
    }
    assertRuleAvailable(siblings, row.header_key, row.header_value);
    row.updated_at = new Date().toISOString();
    // A new header moves the branch of a saved workflow that checks the old one.
    const moved = trigger !== `${row.header_key}=${row.header_value}`;
    const change: TierWorkflowChange | null = moved
      ? { kind: 'trigger', tier: tierRef(row) }
      : null;
    await this.write(agentId, change, (repo) => repo.save(row));
    this.routingCache.invalidateAgent(agentId);
    return row;
  }

  async setEnabled(agentId: string, id: string, enabled: boolean): Promise<HeaderTier> {
    const row = await this.findOrThrow(agentId, id);
    row.enabled = enabled;
    row.updated_at = new Date().toISOString();
    // In a saved workflow, a tier that routes requests has a branch and one that does not has none.
    const change: TierWorkflowChange = enabled
      ? { kind: 'add', tier: tierRef(row) }
      : { kind: 'remove', tierId: row.id };
    await this.write(agentId, change, (repo) => repo.save(row));
    this.routingCache.invalidateAgent(agentId);
    return row;
  }

  async setResponseMode(
    agentId: string,
    id: string,
    responseMode: ResponseMode,
  ): Promise<HeaderTier> {
    const row = await this.findOrThrow(agentId, id);
    assertStreamableResponseMode(
      responseMode,
      `custom tier "${row.name}"`,
      row.override_route,
      row.fallback_routes,
    );
    row.response_mode = responseMode;
    row.updated_at = new Date().toISOString();
    await this.repo.save(row);
    this.routingCache.invalidateAgent(agentId);
    return row;
  }

  async delete(agentId: string, id: string): Promise<void> {
    const row = await this.findOrThrow(agentId, id);
    const change: TierWorkflowChange = { kind: 'remove', tierId: row.id };
    await this.write(agentId, change, (repo) => repo.delete({ id: row.id }));
    this.routingCache.invalidateAgent(agentId);
  }

  async reorder(agentId: string, ids: string[]): Promise<void> {
    const rows = await this.repo.find({ where: { agent_id: agentId } });
    // Bound the loop by the DB-backed tier count, not the user-supplied array
    // length, so a pathological payload can't turn this into an O(user-input)
    // loop (CodeQL: js/loop-bound-injection).
    if (ids.length !== rows.length) {
      throw new BadRequestException('reorder list must include every existing tier exactly once');
    }
    // A Set trims duplicates; if its size still matches the array length, each
    // id was unique. Without this, `[a, a]` on a two-tier agent would pass the
    // length check and silently leave one tier out of the reorder.
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('reorder list must not contain duplicate ids');
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    if (!ids.every((id) => byId.has(id))) {
      throw new BadRequestException('reorder list must include every existing tier exactly once');
    }
    const now = new Date().toISOString();
    for (let i = 0; i < rows.length; i++) {
      const row = byId.get(ids[i])!;
      row.sort_order = i;
      row.updated_at = now;
    }
    await this.repo.save([...byId.values()]);
    this.routingCache.invalidateAgent(agentId);
  }

  async setOverride(
    agentId: string,
    tenantId: string,
    id: string,
    model: string,
    provider?: string,
    authType?: AuthType,
    providerKeyLabel?: string | null,
  ): Promise<HeaderTier> {
    const row = await this.findOrThrow(agentId, id);
    // Store the canonical route whichever published name the caller used. An
    // explicit (provider, authType) the discovery list does not know is kept
    // as given, as before.
    const available = await this.discoveryService.getModelsForAgent(tenantId, row.agent_id);
    const resolution = resolveModelRoute(model, available, {
      provider,
      authType,
      keyLabel: providerKeyLabel,
    });
    const route = resolution.ok
      ? resolution.route
      : explicitRoute(model, provider, authType, providerKeyLabel);
    if (!resolution.ok && !route) {
      throw new BadRequestException(
        describeUnresolvedModel(model, resolution.reason, available, { provider, authType }),
      );
    }
    assertStreamableResponseMode(
      row.response_mode,
      `custom tier "${row.name}"`,
      route,
      row.fallback_routes,
    );
    row.override_route = route;
    row.updated_at = new Date().toISOString();
    await this.repo.save(row);
    this.routingCache.invalidateAgent(agentId);
    return row;
  }

  async clearOverride(agentId: string, id: string): Promise<void> {
    const row = await this.findOrThrow(agentId, id);
    row.override_route = null;
    row.fallback_routes = null;
    row.updated_at = new Date().toISOString();
    await this.repo.save(row);
    this.routingCache.invalidateAgent(agentId);
  }

  async setFallbacks(
    agentId: string,
    tenantId: string,
    id: string,
    models: string[],
    routes?: ModelRoute[],
  ): Promise<ModelRoute[]> {
    const row = await this.findOrThrow(agentId, id);
    const fallbackRoutes = await this.buildFallbackRoutes(
      row.agent_id,
      tenantId,
      models,
      routes,
      readFallbackRoutes(row),
    );
    assertStreamableResponseMode(
      row.response_mode,
      `custom tier "${row.name}"`,
      row.override_route,
      fallbackRoutes,
    );
    row.fallback_routes = fallbackRoutes;
    row.updated_at = new Date().toISOString();
    await this.repo.save(row);
    this.routingCache.invalidateAgent(agentId);
    return row.fallback_routes ?? [];
  }

  async clearFallbacks(agentId: string, id: string): Promise<void> {
    const row = await this.findOrThrow(agentId, id);
    assertStreamableResponseMode(
      row.response_mode,
      `custom tier "${row.name}"`,
      row.override_route,
      null,
    );
    row.fallback_routes = null;
    row.updated_at = new Date().toISOString();
    await this.repo.save(row);
    this.routingCache.invalidateAgent(agentId);
  }

  /**
   * Mirror of {@link TierService.buildFallbackRoutes} — see that docblock for
   * the issue #1790 rationale on why this throws instead of returning null.
   */
  private async buildFallbackRoutes(
    agentId: string,
    tenantId: string,
    models: string[],
    routes?: ModelRoute[],
    storedRoutes?: ModelRoute[] | null,
  ): Promise<ModelRoute[] | null> {
    if (models.length === 0) return null;
    const available = await this.discoveryService.getModelsForAgent(tenantId, agentId);
    const resolution = resolveFallbackRoutes(models, available, routes, storedRoutes);
    if (!resolution.ok) {
      throw new BadRequestException(describeUnresolvedFallback(resolution.model));
    }
    return resolution.routes;
  }

  private async findOrThrow(agentId: string, id: string): Promise<HeaderTier> {
    const row = await this.repo.findOne({ where: { id, agent_id: agentId } });
    if (!row) throw new NotFoundException('Header tier not found');
    return row;
  }
}
