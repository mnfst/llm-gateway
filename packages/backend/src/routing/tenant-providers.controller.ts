import {
  BadGatewayException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { isModelSelected, isNewModel } from 'manifest-shared';
import { TenantCtx, TenantContext } from '../common/decorators/tenant-context.decorator';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelPricingCacheService } from '../model-prices/model-pricing-cache.service';
import { CustomProviderService } from './custom-provider/custom-provider.service';
import {
  filterProvidersForDeployment,
  isProviderAvailableForDeployment,
} from '../common/utils/provider-availability';
import { ProviderService } from './routing-core/provider.service';
import { RoutingCacheService } from './routing-core/routing-cache.service';
import { ModelDiscoveryService } from '../model-discovery/model-discovery.service';
import {
  ProviderKeyParamDto,
  ProviderParamDto,
  RemoveProviderQueryDto,
  RenameProviderKeyDto,
} from './dto/routing.dto';

/**
 * Tenant-level provider management endpoints.
 * Returns all providers for the tenant (not scoped to a specific agent).
 *
 * CONFIG ONLY. This endpoint must stay cheap: it reads `tenant_providers`
 * (small) plus the in-memory pricing cache, and never touches `agent_messages`.
 * Usage stats (consumption_*, last_used_at, sparkline_7d) moved to
 * `GET /api/v1/providers/usage` (ProviderUsageController) so a config read no
 * longer triggers two multi-second scans over the 8GB messages table. The
 * frontend fetches the two halves independently and merges by
 * (provider, auth_type).
 *
 * The mutations below (disconnect, rename, refresh) are the tenant-level
 * twins of the `/routing/:agentName/providers/*` routes. Connections belong to
 * the tenant, so managing one must not require a harness to exist.
 */
@Controller('api/v1/providers')
export class TenantProvidersController {
  constructor(
    @InjectRepository(TenantProvider)
    private readonly providerRepo: Repository<TenantProvider>,
    private readonly pricingCache: ModelPricingCacheService,
    private readonly customProviderService: CustomProviderService,
    private readonly providerService: ProviderService,
    private readonly discoveryService: ModelDiscoveryService,
    private readonly routingCache: RoutingCacheService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  private requireTenant(ctx: TenantContext): string {
    if (!ctx.tenantId) throw new NotFoundException('Provider not found');
    return ctx.tenantId;
  }

  /** Drop every routing cache that can hold a now-stale view of the tenant's providers. */
  private async invalidateTenantRouting(tenantId: string): Promise<void> {
    for (const agentId of await this.providerService.listOwnedAgentIds(tenantId)) {
      this.routingCache.invalidateAgent(agentId);
    }
    this.routingCache.invalidateTenant(tenantId);
  }

  @Post('refresh-models')
  async refreshModels(@TenantCtx() ctx: TenantContext) {
    const tenantId = this.requireTenant(ctx);
    await this.discoveryService.discoverAllForAgent(tenantId, { forceRefresh: true });
    await this.invalidateTenantRouting(tenantId);
    return { ok: true };
  }

  @Post('connections/:id/refresh-models')
  async refreshConnectionModels(@TenantCtx() ctx: TenantContext, @Param('id') id: string) {
    const tenantId = this.requireTenant(ctx);
    const connection = await this.providerRepo.findOne({
      where: { id, tenant_id: tenantId, is_active: true },
    });
    if (
      !connection ||
      connection.provider.startsWith('custom:') ||
      !isProviderAvailableForDeployment(connection.provider)
    ) {
      throw new NotFoundException('Refreshable connection not found');
    }
    try {
      await this.discoveryService.discoverModels(connection, {
        forceRefresh: true,
        requireFreshModels: true,
      });
    } catch {
      throw new BadGatewayException('Could not refresh models for this connection');
    }
    await this.invalidateTenantRouting(tenantId);
    return { ok: true };
  }

  /**
   * Enable one connection on every agent of the tenant (inactive ones and the
   * Playground included). A new connection is enabled only on the agent it was
   * connected through; the Models page and the CLI without
   * --agent call this to make theirs tenant-wide, which also covers OAuth
   * sign-ins whose flow cannot carry that choice.
   */
  @Post('connections/:id/enable-all-agents')
  async enableConnectionForAllAgents(@TenantCtx() ctx: TenantContext, @Param('id') id: string) {
    const tenantId = this.requireTenant(ctx);
    const connection = await this.providerRepo.findOne({
      where: { id, tenant_id: tenantId, is_active: true },
    });
    if (!connection) throw new NotFoundException('Connection not found');
    await this.providerService.enableProviderForAllAgents(tenantId, connection.id);
    return { ok: true };
  }

  @Patch(':provider/keys/:label')
  async renameProviderKey(
    @TenantCtx() ctx: TenantContext,
    @Param() params: ProviderKeyParamDto,
    @Body() body: RenameProviderKeyDto,
  ) {
    const tenantId = this.requireTenant(ctx);
    const updated = await this.providerService.renameKey(
      null,
      tenantId,
      params.provider,
      body.authType ?? 'api_key',
      params.label,
      body.newLabel,
    );
    await this.invalidateTenantRouting(tenantId);
    return {
      id: updated.id,
      provider: updated.provider,
      auth_type: updated.auth_type,
      label: updated.label,
      priority: updated.priority,
    };
  }

  @Delete(':provider')
  async removeProvider(
    @TenantCtx() ctx: TenantContext,
    @Param() params: ProviderParamDto,
    @Query() query: RemoveProviderQueryDto,
  ) {
    const tenantId = this.requireTenant(ctx);
    const { notifications } = await this.providerService.removeProvider(
      null,
      tenantId,
      params.provider,
      query.authType,
      query.label,
    );
    await this.invalidateTenantRouting(tenantId);
    await this.cacheManager.clear();
    return { ok: true, notifications };
  }

  /**
   * List all tenant-level providers (config only). Groups by
   * (provider, auth_type) and returns the connected keys, model counts, and
   * display names. No usage aggregation — see ProviderUsageController.
   */
  @Get()
  async listProviders(
    @TenantCtx() ctx: TenantContext,
    @Query('include_removed') includeRemoved?: string,
  ) {
    const tenantId = ctx.tenantId;
    const withRemoved = includeRemoved === 'true';
    const providers = filterProvidersForDeployment(
      tenantId
        ? [
            ...(await this.providerRepo.find({
              where: { tenant_id: tenantId, removed_at: IsNull() },
            })),
            ...(withRemoved ? await this.removedWithHistory(tenantId) : []),
          ]
        : [],
    );
    // A custom provider (`custom:<uuid>`) keeps its name and models on its own
    // row, and never fills its connection's `cached_models`.
    const customProviders = tenantId ? await this.customProviderService.list(tenantId) : [];
    const customByKey = new Map(
      customProviders.map((cp) => [CustomProviderService.providerKey(cp.id), cp]),
    );
    // A removed custom provider is no longer listed, but its requests still name it.
    const customNames = new Map(
      customProviders.map((cp) => [CustomProviderService.providerKey(cp.id), cp.name]),
    );
    if (tenantId && withRemoved) {
      const removed: Array<{ id: string; name: string }> = await this.providerRepo.query(
        `SELECT id, name FROM custom_providers WHERE tenant_id = $1 AND removed_at IS NOT NULL`,
        [tenantId],
      );
      for (const cp of removed) customNames.set(CustomProviderService.providerKey(cp.id), cp.name);
    }

    // Group providers and build response
    const grouped = new Map<
      string,
      {
        provider: string;
        auth_type: string;
        connections: Array<{
          id: string;
          label: string;
          key_prefix: string | null;
          priority: number;
          connected_at: string;
          updated_at: string;
          models_fetched_at: string | null;
          cached_model_count: number;
          /** How many of them the account uses. */
          active_model_count: number;
          /** How many the provider added since the account chose. */
          new_model_count: number;
          is_active: boolean;
          /** Set only on a removed connection, listed when asked for its history. */
          removed_at?: string;
        }>;
        total_models: number;
      }
    >();

    for (const p of providers) {
      const key = `${p.provider}::${p.auth_type}`;
      const existing = grouped.get(key);
      const custom = customByKey.get(p.provider);

      const selection = this.discoveryService.selectionOf(p);
      const ids = custom?.models
        ? custom.models.map((m) => CustomProviderService.modelKey(custom.id, m.model_name))
        : this.discoveryService.connectionModels(p).map((m) => m.id);
      const modelCount = ids.length;
      const group = existing ?? {
        provider: p.provider,
        auth_type: p.auth_type,
        connections: [],
        total_models: 0,
      };
      grouped.set(key, group);
      group.connections.push({
        id: p.id,
        label: p.label,
        key_prefix: p.key_prefix,
        priority: p.priority,
        connected_at: p.connected_at,
        updated_at: p.updated_at,
        models_fetched_at: p.models_fetched_at,
        cached_model_count: modelCount,
        active_model_count: ids.filter((id) => isModelSelected(selection, id)).length,
        new_model_count: ids.filter((id) => isNewModel(selection, id)).length,
        is_active: p.is_active,
        ...(p.removed_at ? { removed_at: new Date(p.removed_at).toISOString() } : {}),
      });
      group.total_models = Math.max(group.total_models, modelCount);
    }

    const result = Array.from(grouped.values()).map((g) => ({
      provider: g.provider,
      auth_type: g.auth_type,
      display_name: customNames.get(g.provider) ?? null,
      connection_count: g.connections.length,
      connections: g.connections,
      total_models: g.total_models,
    }));

    // Count models per provider from the global pricing cache (covers all providers, connected or not)
    const allPricing = this.pricingCache.getAll();
    const modelCountByProvider = new Map<string, number>();
    for (const entry of allPricing) {
      const prov = entry.provider?.toLowerCase();
      if (prov) {
        modelCountByProvider.set(prov, (modelCountByProvider.get(prov) ?? 0) + 1);
      }
    }

    return {
      providers: result,
      model_counts: Object.fromEntries(modelCountByProvider),
    };
  }

  /** Removed connections that still name requests, for the filters of the history. */
  private async removedWithHistory(tenantId: string): Promise<TenantProvider[]> {
    const removed = await this.providerRepo.find({
      where: { tenant_id: tenantId, removed_at: Not(IsNull()) },
    });
    if (removed.length === 0) return [];
    const used: Array<{ id: string }> = await this.providerRepo.query(
      `SELECT DISTINCT tenant_provider_id AS id FROM agent_messages
        WHERE tenant_id = $1 AND tenant_provider_id = ANY($2)`,
      [tenantId, removed.map((row) => row.id)],
    );
    const ids = new Set(used.map((row) => row.id));
    return removed.filter((row) => ids.has(row.id));
  }
}
