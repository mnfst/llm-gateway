import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { CustomProvider, CustomProviderModel } from '../../entities/custom-provider.entity';
import { IngestEventBusService } from '../../common/services/ingest-event-bus.service';
import { trackPendingWork } from '../../common/utils/pending-work';
import { ModelPricingCacheService } from '../../model-prices/model-pricing-cache.service';
import { CUSTOM_PROVIDER_MODEL_LIMIT } from '../dto/custom-provider.dto';
import { ProviderService } from '../routing-core/provider.service';
import { RoutingCacheService } from '../routing-core/routing-cache.service';
import { CustomProviderService, isLocalCustomProviderName } from './custom-provider.service';

/** How often a remote server is read, at most. A local one is read every time. */
export const REMOTE_SYNC_INTERVAL_MS = 10 * 60_000;
/** A longer list is not one a person picks from: it is left alone. */
export const MAX_LISTED_MODELS = 5000;

/**
 * Keeps the model lists of custom providers and local servers (LM Studio,
 * llama.cpp) current: a model the server starts to list joins the provider's
 * list by itself.
 *
 * It only ever adds. A model the user left out stays out, one that is gone from
 * the server stays on the routes that use it, and names, prices and limits the
 * user typed are never touched. A server that lists no models, or is off,
 * changes nothing.
 */
@Injectable()
export class CustomModelSyncService {
  private readonly logger = new Logger(CustomModelSyncService.name);
  private readonly running = new Map<string, Promise<boolean>>();
  private readonly lastRead = new Map<string, number>();

  constructor(
    @InjectRepository(CustomProvider)
    private readonly repo: Repository<CustomProvider>,
    private readonly customProviders: CustomProviderService,
    private readonly providerService: ProviderService,
    private readonly routingCache: RoutingCacheService,
    private readonly pricingCache: ModelPricingCacheService,
    private readonly eventBus: IngestEventBusService,
  ) {}

  /** Read the server of every connected custom provider. True when a list grew. */
  async syncTenant(tenantId: string): Promise<boolean> {
    const connected = (await this.providerService.getProviders(tenantId))
      .filter((p) => p.is_active && CustomProviderService.isCustom(p.provider))
      .map((p) => CustomProviderService.extractId(p.provider));
    if (connected.length === 0) return false;
    const rows = await this.repo.find({
      where: { tenant_id: tenantId, id: In([...new Set(connected)]), removed_at: IsNull() },
    });
    const due = rows.filter((cp) => isLocalCustomProviderName(cp.name) || this.isDue(cp.id));
    const grew = await Promise.all(due.map((cp) => this.sync(cp)));
    return grew.includes(true);
  }

  /**
   * Note what the server lists right after the user picked among it, without
   * making them wait: whatever it lists later is new.
   */
  noteListed(cp: CustomProvider): void {
    if (cp.known_models == null) void trackPendingWork(this.sync(cp));
  }

  private isDue(id: string): boolean {
    const now = Date.now();
    for (const [key, at] of this.lastRead) {
      if (now - at >= REMOTE_SYNC_INTERVAL_MS) this.lastRead.delete(key);
    }
    return !this.lastRead.has(id);
  }

  /** One read per provider at a time. Never throws. */
  private sync(cp: CustomProvider): Promise<boolean> {
    const current = this.running.get(cp.id);
    if (current) return current;
    this.lastRead.set(cp.id, Date.now());
    const run = this.read(cp)
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.debug(`Model list of custom provider ${cp.id} not read: ${message}`);
        return false;
      })
      .finally(() => this.running.delete(cp.id));
    this.running.set(cp.id, run);
    return run;
  }

  private async read(cp: CustomProvider): Promise<boolean> {
    const key = await this.customProviders.loadStoredApiKey(
      cp.tenant_id,
      cp.id,
      cp.base_url,
      cp.api_kind,
    );
    const listed = await this.customProviders.probeModels(cp.base_url, key, cp.api_kind, cp.name);
    if (listed.length === 0 || listed.length > MAX_LISTED_MODELS) return false;
    const added = await this.repo.manager.transaction((manager) =>
      this.addNew(manager.getRepository(CustomProvider), cp, listed),
    );
    if (added === 0) return false;
    this.routingCache.invalidateTenant(cp.tenant_id);
    await this.pricingCache.reload();
    this.eventBus.emit(cp.tenant_id, 'routing');
    this.logger.log(`Added ${added} new model(s) to custom provider ${cp.id}`);
    return true;
  }

  /** Under a row lock, so an edit made while the server was read is not lost. */
  private async addNew(
    repo: Repository<CustomProvider>,
    read: CustomProvider,
    listed: readonly CustomProviderModel[],
  ): Promise<number> {
    const row = await repo.findOne({
      // A provider removed while its server was read keeps the list it had.
      where: { id: read.id, tenant_id: read.tenant_id, removed_at: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!row || row.base_url !== read.base_url || row.api_kind !== read.api_kind) return 0;

    const seen = new Set([...(row.known_models ?? []), ...row.models.map((m) => m.model_name)]);
    const unseen = listed.filter((m) => !seen.has(m.model_name));
    if (row.known_models !== null && unseen.length === 0) return 0;
    const known_models = [
      ...new Set([...(row.known_models ?? []), ...listed.map((m) => m.model_name)]),
    ];
    // First read: these are the models the user chose among, not new ones.
    const room = CUSTOM_PROVIDER_MODEL_LIMIT - row.models.length;
    const fresh = row.known_models === null ? [] : unseen.slice(0, Math.max(0, room));
    await repo.update(row.id, {
      known_models,
      ...(fresh.length > 0 && { models: [...row.models, ...this.toModels(row.name, fresh)] }),
    });
    return fresh.length;
  }

  /** The same values as a model picked by hand; local models cost nothing. */
  private toModels(name: string, models: readonly CustomProviderModel[]): CustomProviderModel[] {
    if (!isLocalCustomProviderName(name)) {
      return this.customProviders.enrichCustomProviderModels(name, models);
    }
    const free = models.map(({ model_name, runtime_context_window }) => ({
      model_name,
      input_price_per_million_tokens: 0,
      output_price_per_million_tokens: 0,
      ...(runtime_context_window !== undefined && { runtime_context_window }),
    }));
    return this.customProviders.enrichCustomProviderModels(name, free);
  }
}
