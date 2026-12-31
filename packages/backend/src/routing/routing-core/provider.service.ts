import {
  Inject,
  Optional,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, FindOptionsWhere, EntityManager, IsNull } from 'typeorm';
import { TenantProvider } from '../../entities/tenant-provider.entity';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { TierAssignment } from '../../entities/tier-assignment.entity';
import { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import { Agent } from '../../entities/agent.entity';
import { HeaderTier } from '../../entities/header-tier.entity';
import { AgentMessage } from '../../entities/agent-message.entity';
import { ModelPricingCacheService } from '../../model-prices/model-pricing-cache.service';
import { RoutingCacheService } from './routing-cache.service';
import { randomUUID } from 'crypto';
import {
  encrypt,
  decryptWithAny,
  getEncryptionSecret,
  getDecryptionSecrets,
} from '../../common/utils/crypto.util';
import {
  isManifestUsableProvider,
  isSupportedSubscriptionProvider,
} from '../../common/utils/subscription-support';
import {
  applySelectionChange,
  firstSelection,
  MAX_KEYS_PER_PROVIDER,
  type AuthType,
  type ModelRoute,
} from 'manifest-shared';
import {
  QWEN_REGION_VALIDATION_MESSAGE,
  detectQwenRegion,
  isQwenRegion,
  isQwenResolvedEndpoint,
  normalizeQwenCompatibleBaseUrl,
} from '../qwen-region';
import {
  DEFAULT_BEDROCK_REGION,
  detectBedrockRegionFromApiKey,
  isBedrockProvider,
  isBedrockRegion,
} from '../bedrock-region';
import {
  getSubscriptionEndpointRegionConfig,
  SubscriptionEndpointRegionConfig,
} from '../subscription-region';
import {
  MINIMAX_API_KEY_REGION_VALIDATION_MESSAGE,
  isMinimaxRegion,
} from '../oauth/minimax/minimax-oauth-helpers';
import { isUniqueViolationOn } from '../../common/utils/unique-violation.util';
import {
  formatCompatibleEndpoint,
  parseCompatibleEndpoint,
} from '../../common/utils/compatible-endpoint';
import { PROVIDER_BY_ID_OR_ALIAS } from '../../common/constants/providers';
import { ModelCatalogService } from '../../model-catalog/model-catalog.service';
import { filterProvidersForDeployment } from '../../common/utils/provider-availability';
import { getManagedFreeProviderConfig } from '../../common/constants/managed-free-providers';

const MAX_KEYS_MANAGED_FREE_PROVIDER = 1;
const MAX_LABEL_LENGTH = 50;
const DEFAULT_LABEL = 'Default';
// Bounds for withSubscriptionCredentialLock's critical section (the provider
// OAuth refresh HTTP call runs inside it). lock_timeout caps a second replica's
// wait for the row lock; idle_in_transaction caps how long a hung refresh pins
// the pooled connection.
const SUBSCRIPTION_LOCK_TIMEOUT = '5s';
const SUBSCRIPTION_REFRESH_IDLE_TIMEOUT = '20s';

interface ProviderRouteReference {
  agentName: string;
  surface: 'tier' | 'specificity' | 'header';
  name: string;
  model: string;
  position: string;
}

/** What a new connection starts with: who can use it, and which of its models. */
export interface ConnectionAccess {
  /** Enable it on every agent the tenant owns, not only the connecting agent. */
  enableForAllAgents?: boolean;
  /** The models to use, and no other. Every model when left out. */
  models?: readonly string[];
}

interface OwnedAgentRouteTarget {
  id: string;
  name: string;
}

/** Connecting for a model turns it on. A connection in use keeps its other models. */
function chooseModels(row: TenantProvider, wasInactive: boolean, models?: readonly string[]): void {
  if (!models) return;
  if (wasInactive) row.model_selection = firstSelection(models);
  else if (row.model_selection) {
    row.model_selection = applySelectionChange(row.model_selection, row.model_selection.known, {
      activate: models,
    });
  }
}

@Injectable()
export class ProviderService {
  private readonly logger = new Logger(ProviderService.name);

  constructor(
    @InjectRepository(TenantProvider)
    private readonly providerRepo: Repository<TenantProvider>,
    @InjectRepository(TierAssignment)
    private readonly tierRepo: Repository<TierAssignment>,
    @InjectRepository(SpecificityAssignment)
    private readonly specificityRepo: Repository<SpecificityAssignment>,
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
    @InjectRepository(HeaderTier)
    private readonly headerTierRepo: Repository<HeaderTier>,
    private readonly pricingCache: ModelPricingCacheService,
    private readonly routingCache: RoutingCacheService,
    @InjectRepository(AgentEnabledProvider)
    private readonly enabledProviderRepo: Repository<AgentEnabledProvider> | null = null,
    @Optional()
    @Inject(ModelCatalogService)
    private readonly modelCatalog: ModelCatalogService | null = null,
  ) {}

  /**
   * Resolve the TenantProvider repository against an optional transaction
   * manager. Callers that need the companion-row dance to be atomic (custom
   * providers: custom_providers + tenant_providers must commit or roll back
   * together) pass the manager of their enclosing transaction; everyone else
   * gets the injected repository.
   */
  private tenantProviderRepo(manager?: EntityManager): Repository<TenantProvider> {
    return manager ? manager.getRepository(TenantProvider) : this.providerRepo;
  }

  /** Transaction-aware counterpart of `enabledProviderRepo` (see tenantProviderRepo). */
  private agentEnabledProviderRepo(
    manager?: EntityManager,
  ): Repository<AgentEnabledProvider> | null {
    if (!this.enabledProviderRepo) return null;
    return manager ? manager.getRepository(AgentEnabledProvider) : this.enabledProviderRepo;
  }

  private agentMessageRepo(manager?: EntityManager): Repository<AgentMessage> {
    return manager
      ? manager.getRepository(AgentMessage)
      : this.providerRepo.manager.getRepository(AgentMessage);
  }

  /**
   * Back-compat entry point retained for callers that used to refresh automatic
   * routes after provider/model changes. Model routing is now user-controlled,
   * so this only invalidates caches.
   */
  async recalculateTiers(agentId: string, tenantId: string): Promise<void> {
    this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Invalidate routing/model caches for every owned agent. Provider lifecycle
   * changes no longer create, refresh, or remove model routes.
   */
  async recalculateTiersForTenant(tenantId: string): Promise<void> {
    for (const agentId of await this.listOwnedAgentIds(tenantId)) {
      this.routingCache.invalidateAgent(agentId);
    }
    this.routingCache.invalidateTenant(tenantId);
  }

  async getProviders(tenantId: string): Promise<TenantProvider[]> {
    const cached = this.routingCache.getProviders(tenantId);
    if (cached) return filterProvidersForDeployment(cached);

    await this.cleanupUnsupportedSubscriptionProviders(tenantId);
    const providers = filterProvidersForDeployment(
      // A removed connection is history only: no list, route or toggle reaches it.
      (
        await this.providerRepo.find({ where: { tenant_id: tenantId, removed_at: IsNull() } })
      ).filter(isManifestUsableProvider),
    );
    this.routingCache.setProviders(tenantId, providers);
    return providers;
  }

  async enableProviderForAgent(
    agentId: string,
    userProviderId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const enabledRepo = this.agentEnabledProviderRepo(manager);
    if (!enabledRepo) return;
    await enabledRepo
      .createQueryBuilder()
      .insert()
      .into(AgentEnabledProvider)
      .values({ agent_id: agentId, tenant_provider_id: userProviderId })
      .orIgnore()
      .execute();
  }

  /**
   * A NEW agent appears: it starts with every usable connection the tenant
   * already has, so a fresh key can route right away. The user turns off the
   * ones it must not use from the key's Providers tab. (A new CONNECTION goes
   * the other way: only the agent it was connected for gets it, see
   * grantNewConnection.) Route assignment remains user-controlled.
   */
  async enableAllProvidersForAgent(
    agentId: string,
    tenantId: string,
    manager?: EntityManager,
  ): Promise<void> {
    for (const provider of await this.getProviders(tenantId)) {
      if (!provider.is_active) continue;
      await this.enableProviderForAgent(agentId, provider.id, manager);
    }
    this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Enable a connection on every agent the tenant owns. Only for connections
   * made without an agent in context (custom provider definitions, the managed
   * free provider) or when the caller asks for it explicitly: see
   * grantNewConnection. Route assignment remains user-controlled. No-op safe
   * when the tenant owns 0 agents.
   */
  async enableProviderForAllAgents(
    tenantId: string,
    userProviderId: string,
    manager?: EntityManager,
  ): Promise<void> {
    for (const agentId of await this.listOwnedAgentIds(tenantId)) {
      await this.enableProviderForAgent(agentId, userProviderId, manager);
      this.routingCache.invalidateAgent(agentId);
    }
    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Decide which agents a connection that just became usable is enabled on: a
   * brand-new row, or a disconnected row being reconnected (removeProvider()
   * deleted its agent_enabled_providers rows, so it starts from nothing).
   *
   * Connected for one agent, it is enabled on that agent only, plus the
   * reserved Playground agent (whose pool is every connection). Other agents
   * get it when the user enables it for them, so a key added for one app never
   * reaches another app's routes (#3220). With no agent in context
   * (agentId = null: custom provider definitions, the managed free provider)
   * or when the caller asks for it, it is enabled on every agent.
   */
  private async grantNewConnection(
    agentId: string | null,
    tenantId: string,
    userProviderId: string,
    access: ConnectionAccess,
    manager?: EntityManager,
  ): Promise<void> {
    if (agentId === null || access.enableForAllAgents) {
      await this.enableProviderForAllAgents(tenantId, userProviderId, manager);
      return;
    }
    const agentIds = new Set([agentId, ...(await this.listPlaygroundAgentIds(tenantId))]);
    for (const id of agentIds) {
      await this.enableProviderForAgent(id, userProviderId, manager);
      this.routingCache.invalidateAgent(id);
    }
    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Reactivating a disconnected row grants it like a new connection. Rotating
   * an active key never reaches this (wasInactive=false): other agents keep
   * their access as it was, and only the connecting agent is (re)enabled by
   * afterProviderChange, since the user reconnected the key for it.
   */
  private async grantIfReactivated(
    wasInactive: boolean,
    agentId: string | null,
    tenantId: string,
    userProviderId: string,
    access: ConnectionAccess,
    manager?: EntityManager,
  ): Promise<void> {
    if (!wasInactive) return;
    await this.grantNewConnection(agentId, tenantId, userProviderId, access, manager);
  }

  private async listPlaygroundAgentIds(tenantId: string): Promise<string[]> {
    const rows = await this.agentRepo.find({
      where: { tenant_id: tenantId, is_playground: true, deleted_at: IsNull() },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  private async deleteProviderAccess(
    userProviderIds: string[],
    manager?: EntityManager,
  ): Promise<void> {
    const enabledRepo = this.agentEnabledProviderRepo(manager);
    if (!enabledRepo || userProviderIds.length === 0) return;
    await enabledRepo.delete({ tenant_provider_id: In(userProviderIds) });
  }

  /**
   * Run OAuth refresh work while holding a row lock on the subscription
   * credential (`SELECT … FOR UPDATE`). Multi-replica backends serialize on
   * this lock so two instances cannot rotate the same refresh token.
   *
   * Keep the critical section short: re-read → maybe refresh → write. The
   * provider refresh HTTP call runs while the lock is held (needed so two
   * replicas cannot both rotate), so the section is BOUNDED: `lock_timeout`
   * caps how long a second replica waits for the lock, and
   * `idle_in_transaction_session_timeout` caps how long a hung refresh can pin
   * this pooled connection — without them a stuck provider could hold a
   * connection indefinitely and starve the pool. `SET LOCAL` scopes both to
   * this transaction (the sanctioned pattern under PgBouncer, which strips the
   * server defaults).
   */
  async withSubscriptionCredentialLock<T>(
    tenantId: string,
    provider: string,
    label: string | undefined,
    fn: (ops: {
      readFreshRaw: () => Promise<string | null>;
      writeRaw: (raw: string) => Promise<void>;
    }) => Promise<T>,
  ): Promise<T> {
    // Trim before lowercasing to match normalizeLabel (which trims at store
    // time) — a label carrying stray whitespace must still find its stored row,
    // otherwise the lock misses an existing credential and a rotated token is
    // discarded (bricking it).
    const wantedLabel = (label ?? DEFAULT_LABEL).trim().toLowerCase();
    let didWrite = false;
    const result = await this.providerRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(TenantProvider);
      await manager.query(`SET LOCAL lock_timeout = '${SUBSCRIPTION_LOCK_TIMEOUT}'`);
      await manager.query(
        `SET LOCAL idle_in_transaction_session_timeout = '${SUBSCRIPTION_REFRESH_IDLE_TIMEOUT}'`,
      );
      // Lock the matching subscription row for this tenant/provider/label.
      // LOWER(label) matches the unique index and pinned-route casing quirks.
      const row =
        (await repo
          .createQueryBuilder('tp')
          .setLock('pessimistic_write')
          .where('tp.tenant_id = :tenantId', { tenantId })
          .andWhere('tp.provider = :provider', { provider })
          .andWhere(`tp.auth_type = 'subscription'`)
          .andWhere('LOWER(tp.label) = :label', { label: wantedLabel })
          // A removed connection keeps its name in history only: never its token.
          .andWhere('tp.removed_at IS NULL')
          .getOne()) ?? null;

      return fn({
        readFreshRaw: async () => {
          if (!row?.api_key_encrypted) return null;
          try {
            return decryptWithAny(row.api_key_encrypted, getDecryptionSecrets()).plaintext;
          } catch {
            return null;
          }
        },
        writeRaw: async (raw: string) => {
          if (!row) {
            throw new Error(
              `No subscription credential row to persist for ${provider}/${wantedLabel}`,
            );
          }
          const encrypted = encrypt(raw, getEncryptionSecret());
          const keyPrefix = raw.substring(0, 8);
          const updatedAt = new Date().toISOString();
          // Write inside a SAVEPOINT (nested transaction) so a transient save
          // failure rolls back only this statement, not the whole locked
          // transaction. A bare save on the outer tx would abort it, and the
          // coordinator's persist retry — running on the same held lock — would
          // then fail every attempt with "current transaction is aborted",
          // silently discarding the already-rotated token (a brick).
          await manager.transaction(async (sub) => {
            await sub
              .getRepository(TenantProvider)
              .update(
                { id: row.id },
                { api_key_encrypted: encrypted, key_prefix: keyPrefix, updated_at: updatedAt },
              );
          });
          // Keep the in-memory row consistent for any subsequent readFreshRaw.
          row.api_key_encrypted = encrypted;
          row.key_prefix = keyPrefix;
          row.updated_at = updatedAt;
          didWrite = true;
          // Cache invalidation is deferred until AFTER commit (below).
          // Invalidating here — before COMMIT — opens a window where a
          // concurrent read re-caches the still-committed pre-rotation blob,
          // which would then be refreshed again on the next hop.
        },
      });
    });
    // Post-commit: the rotated blob is durable, so busting the cache now
    // guarantees the next hop reads the new value and no reader can re-cache the
    // old one.
    if (didWrite) this.routingCache.invalidateTenant(tenantId);
    return result;
  }

  async upsertProvider(
    agentId: string | null,
    tenantId: string,
    provider: string,
    apiKey?: string,
    authType?: AuthType,
    region?: string,
    label?: string,
    createdByUserId?: string | null,
    manager?: EntityManager,
    access: ConnectionAccess = {},
  ): Promise<{ provider: TenantProvider; isNew: boolean }> {
    const effectiveAuthType = authType ?? 'api_key';
    const trimmedLabel = this.normalizeLabel(label, effectiveAuthType);
    const repo = this.tenantProviderRepo(manager);

    if (trimmedLabel) {
      return this.upsertProviderWithLabel(
        agentId,
        tenantId,
        provider,
        apiKey,
        effectiveAuthType,
        region,
        trimmedLabel,
        createdByUserId,
        manager,
        access,
      );
    }

    // Legacy single-key path: matches on (tenant_id, provider, auth_type) +
    // label='Default' and updates the existing row in place. Preserves the
    // back-compat surface for clients that don't know about labels — the
    // migration backfilled every pre-existing row with label='Default', so
    // this lookup is unambiguous (the unique index guarantees at most one
    // 'Default' row per tuple).
    const existing = await repo.findOne({
      where: {
        tenant_id: tenantId,
        provider,
        auth_type: effectiveAuthType,
        label: DEFAULT_LABEL,
        removed_at: IsNull(),
      },
    });
    const resolvedRegion = await this.resolveProviderRegion(
      provider,
      effectiveAuthType,
      region,
      apiKey,
      existing,
    );
    const apiKeyEncrypted = apiKey ? encrypt(apiKey, getEncryptionSecret()) : null;
    const keyPrefix = apiKey ? apiKey.substring(0, 8) : null;

    if (existing) {
      // Captured BEFORE mutation: a disconnected row being reconnected must
      // fan back out below; rotating an active key must NOT (per-agent
      // disables survive rotation).
      const wasInactive = !existing.is_active;
      if (apiKeyEncrypted !== null) {
        existing.api_key_encrypted = apiKeyEncrypted;
        existing.key_prefix = keyPrefix;
      }
      existing.region = resolvedRegion;
      existing.is_active = true;
      existing.updated_at = new Date().toISOString();
      chooseModels(existing, wasInactive, access.models);
      // Access rows written while it was disconnected must not come back with it.
      if (wasInactive) await this.deleteProviderAccess([existing.id], manager);
      await repo.save(existing);
      await this.grantIfReactivated(wasInactive, agentId, tenantId, existing.id, access, manager);
      await this.afterProviderChange(agentId, tenantId, existing.id, manager);
      return { provider: existing, isNew: false };
    }

    const record: TenantProvider = Object.assign(new TenantProvider(), {
      id: randomUUID(),
      tenant_id: tenantId,
      created_by_user_id: createdByUserId ?? null,
      provider,
      auth_type: effectiveAuthType,
      label: DEFAULT_LABEL,
      priority: 0,
      api_key_encrypted: apiKeyEncrypted,
      key_prefix: keyPrefix,
      region: resolvedRegion,
      is_active: true,
      model_selection: access.models ? firstSelection(access.models) : null,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    if (!(await this.insertConnection(record, manager))) {
      return this.upsertProvider(
        agentId,
        tenantId,
        provider,
        apiKey,
        authType,
        region,
        label,
        createdByUserId,
        manager,
        access,
      );
    }
    await this.grantNewConnection(agentId, tenantId, record.id, access, manager);
    return { provider: record, isNew: true };
  }

  /**
   * False when a simultaneous request connected the same provider first: the
   * caller starts over and finds that row. Inside a caller's transaction the
   * failure has already aborted it, so it is thrown.
   */
  private async insertConnection(
    record: TenantProvider,
    manager: EntityManager | undefined,
  ): Promise<boolean> {
    try {
      await this.tenantProviderRepo(manager).insert(record);
      return true;
    } catch (error) {
      if (manager || !isUniqueViolationOn('tenant_providers', error)) throw error;
      return false;
    }
  }

  private async upsertProviderWithLabel(
    agentId: string | null,
    tenantId: string,
    provider: string,
    apiKey: string | undefined,
    authType: AuthType,
    region: string | undefined,
    label: string,
    createdByUserId: string | null | undefined,
    manager: EntityManager | undefined,
    access: ConnectionAccess,
  ): Promise<{ provider: TenantProvider; isNew: boolean }> {
    const repo = this.tenantProviderRepo(manager);
    // A removed connection keeps its id and history: its name goes to a new one.
    const existingRows = await repo.find({
      where: { tenant_id: tenantId, provider, auth_type: authType, removed_at: IsNull() },
    });
    const existing =
      existingRows.find((r) => r.label.toLowerCase() === label.toLowerCase()) ?? null;
    const resolvedRegion = await this.resolveProviderRegion(
      provider,
      authType,
      region,
      apiKey,
      existing,
    );
    const apiKeyEncrypted = apiKey ? encrypt(apiKey, getEncryptionSecret()) : null;
    const keyPrefix = apiKey ? apiKey.substring(0, 8) : null;

    if (existing) {
      // Captured BEFORE mutation — see the same dance in upsertProvider.
      const wasInactive = !existing.is_active;
      if (apiKeyEncrypted !== null) {
        existing.api_key_encrypted = apiKeyEncrypted;
        existing.key_prefix = keyPrefix;
      }
      existing.region = resolvedRegion;
      existing.is_active = true;
      existing.updated_at = new Date().toISOString();
      chooseModels(existing, wasInactive, access.models);
      // Access rows written while it was disconnected must not come back with it.
      if (wasInactive) await this.deleteProviderAccess([existing.id], manager);
      await repo.save(existing);
      await this.grantIfReactivated(wasInactive, agentId, tenantId, existing.id, access, manager);
      await this.afterProviderChange(agentId, tenantId, existing.id, manager);
      return { provider: existing, isNew: false };
    }

    const activeCount = existingRows.filter((r) => r.is_active).length;
    const managedFreeConfig = getManagedFreeProviderConfig(provider);
    const maxKeys = managedFreeConfig ? MAX_KEYS_MANAGED_FREE_PROVIDER : MAX_KEYS_PER_PROVIDER;
    if (activeCount >= maxKeys) {
      throw new BadRequestException(
        maxKeys === 1
          ? `You can connect at most 1 key for ${managedFreeConfig!.displayName}`
          : `You can connect at most ${maxKeys} keys per provider`,
      );
    }

    // If the same API key value already exists (active or inactive), update
    // that row instead of creating a duplicate. This handles OAuth reconnects
    // where the token is the same but nextOAuthLabel() generated a new label.
    if (apiKey) {
      const sameKey = existingRows.find(
        (r) => !!r.api_key_encrypted && this.decryptOrNull(r.api_key_encrypted) === apiKey,
      );
      if (sameKey) {
        // Captured BEFORE mutation — see the same dance in upsertProvider.
        const wasInactive = !sameKey.is_active;
        sameKey.region = resolvedRegion;
        sameKey.is_active = true;
        sameKey.updated_at = new Date().toISOString();
        chooseModels(sameKey, wasInactive, access.models);
        if (wasInactive) await this.deleteProviderAccess([sameKey.id], manager);
        await repo.save(sameKey);
        await this.grantIfReactivated(wasInactive, agentId, tenantId, sameKey.id, access, manager);
        await this.afterProviderChange(agentId, tenantId, sameKey.id, manager);
        return { provider: sameKey, isNew: false };
      }
    }

    const record: TenantProvider = Object.assign(new TenantProvider(), {
      id: randomUUID(),
      tenant_id: tenantId,
      created_by_user_id: createdByUserId ?? null,
      provider,
      auth_type: authType,
      label,
      priority: this.nextPriority(existingRows),
      api_key_encrypted: apiKeyEncrypted,
      key_prefix: keyPrefix,
      region: resolvedRegion,
      is_active: true,
      model_selection: access.models ? firstSelection(access.models) : null,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    if (!(await this.insertConnection(record, manager))) {
      return this.upsertProvider(
        agentId,
        tenantId,
        provider,
        apiKey,
        authType,
        region,
        label,
        createdByUserId,
        manager,
        access,
      );
    }
    await this.grantNewConnection(agentId, tenantId, record.id, access, manager);
    return { provider: record, isNew: true };
  }

  async renameKey(
    agentId: string | null,
    tenantId: string,
    provider: string,
    authType: AuthType,
    currentLabel: string,
    newLabel: string,
  ): Promise<TenantProvider> {
    const trimmed = newLabel.trim();
    this.assertLabelLooksValid(trimmed);

    const rows = await this.providerRepo.find({
      where: { tenant_id: tenantId, provider, auth_type: authType, removed_at: IsNull() },
    });
    const target = rows.find((r) => r.label.toLowerCase() === currentLabel.toLowerCase());
    if (!target) throw new NotFoundException('Provider key not found');
    if (rows.some((r) => r.id !== target.id && r.label.toLowerCase() === trimmed.toLowerCase())) {
      throw new BadRequestException(`A key named "${trimmed}" already exists for this provider`);
    }

    const previousLabel = target.label;
    target.label = trimmed;
    target.updated_at = new Date().toISOString();
    await this.providerRepo.save(target);
    await this.relabelOverrides(tenantId, provider, authType, previousLabel, trimmed);
    if (agentId !== null) this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);
    return target;
  }

  async reorderKeys(
    agentId: string,
    tenantId: string,
    provider: string,
    authType: AuthType,
    orderedLabels: string[],
  ): Promise<TenantProvider[]> {
    const allRows = await this.providerRepo.find({
      where: { tenant_id: tenantId, provider, auth_type: authType },
    });
    const rows = allRows.filter((r) => r.is_active);
    if (rows.length === 0) throw new NotFoundException('Provider not found');

    const byLabel = new Map(rows.map((r) => [r.label.toLowerCase(), r]));
    if (orderedLabels.length !== rows.length) {
      throw new BadRequestException(
        `Reorder must include exactly ${rows.length} labels for this provider`,
      );
    }
    const seen = new Set<string>();
    for (const label of orderedLabels) {
      const lower = label.toLowerCase();
      if (seen.has(lower)) {
        throw new BadRequestException(`Duplicate label "${label}" in reorder request`);
      }
      seen.add(lower);
      if (!byLabel.has(lower)) {
        throw new BadRequestException(`Unknown label "${label}" in reorder request`);
      }
    }

    const now = new Date().toISOString();
    const updated: TenantProvider[] = [];
    for (let i = 0; i < orderedLabels.length; i++) {
      const row = byLabel.get(orderedLabels[i].toLowerCase())!;
      row.priority = i;
      row.updated_at = now;
      updated.push(row);
    }
    await this.providerRepo.save(updated);
    this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);
    return updated;
  }

  private async resolveProviderRegion(
    provider: string,
    authType: AuthType,
    requestedRegion: string | undefined,
    apiKey: string | undefined,
    existing: TenantProvider | null,
  ): Promise<string | null> {
    const lower = provider.toLowerCase();

    if (lower === 'minimax' && authType === 'api_key') {
      if (requestedRegion === undefined) {
        return isMinimaxRegion(existing?.region ?? undefined) ? existing!.region : null;
      }
      if (!isMinimaxRegion(requestedRegion)) {
        throw new BadRequestException(MINIMAX_API_KEY_REGION_VALIDATION_MESSAGE);
      }
      return requestedRegion;
    }

    const subscriptionRegionConfig = getSubscriptionEndpointRegionConfig(lower, authType);
    if (subscriptionRegionConfig) {
      return this.resolveSubscriptionEndpointRegion(
        subscriptionRegionConfig,
        requestedRegion,
        existing,
      );
    }

    if (isBedrockProvider(lower) && authType === 'api_key') {
      if (requestedRegion !== undefined) {
        if (!isBedrockRegion(requestedRegion)) {
          throw new BadRequestException('AWS Bedrock region must be a valid AWS region code');
        }
        return requestedRegion;
      }

      const detectedRegion = detectBedrockRegionFromApiKey(apiKey);
      if (detectedRegion) return detectedRegion;
      return isBedrockRegion(existing?.region) ? existing.region : DEFAULT_BEDROCK_REGION;
    }

    const isQwenProvider = lower === 'qwen' || lower === 'alibaba';
    if (!isQwenProvider) return this.resolveCatalogEndpoint(lower, authType, apiKey, existing);
    if (authType !== 'api_key') return null;

    if (requestedRegion === undefined) {
      if (apiKey) {
        return this.detectQwenRegionOrThrow(apiKey);
      }
      return isQwenResolvedEndpoint(existing?.region) ? existing.region : null;
    }

    if (!isQwenRegion(requestedRegion)) {
      throw new BadRequestException(QWEN_REGION_VALIDATION_MESSAGE);
    }

    const qwenEndpoint = normalizeQwenCompatibleBaseUrl(requestedRegion);
    if (qwenEndpoint) return qwenEndpoint;
    if (requestedRegion !== 'auto') return requestedRegion;

    const keyToProbe = await this.getQwenDetectionKey(apiKey, existing);
    if (!keyToProbe) {
      return isQwenResolvedEndpoint(existing?.region) ? existing.region : null;
    }

    return this.detectQwenRegionOrThrow(keyToProbe);
  }

  /**
   * Where a provider this gateway has no code for is reached, from the model
   * catalog (see compatible-endpoint.ts). A new key goes to the catalog's
   * current address; a saved one keeps the address it was given for.
   */
  private resolveCatalogEndpoint(
    provider: string,
    authType: AuthType,
    apiKey: string | undefined,
    existing: TenantProvider | null,
  ): string | null {
    if (provider.startsWith('custom:') || PROVIDER_BY_ID_OR_ALIAS.has(provider)) return null;
    const saved = parseCompatibleEndpoint(existing?.region) ? existing!.region : null;
    if (saved && !apiKey) return saved;
    const endpoint = this.modelCatalog?.compatibleEndpoint(provider);
    if (endpoint && authType === 'api_key') return formatCompatibleEndpoint(endpoint);
    if (saved) return saved;
    throw new BadRequestException(`Unknown provider: ${provider}`);
  }

  private resolveSubscriptionEndpointRegion(
    config: SubscriptionEndpointRegionConfig,
    requestedRegion: string | undefined,
    existing: TenantProvider | null,
  ): string | null {
    if (requestedRegion === undefined) {
      const existingRegion = existing?.region;
      return typeof existingRegion === 'string' && config.isRegion(existingRegion)
        ? existingRegion
        : null;
    }
    if (!config.isRegion(requestedRegion)) {
      throw new BadRequestException(config.validationMessage);
    }
    return requestedRegion;
  }

  private async getQwenDetectionKey(
    apiKey: string | undefined,
    existing: TenantProvider | null,
  ): Promise<string | null> {
    if (apiKey) return apiKey;
    if (!existing?.api_key_encrypted) return null;

    try {
      return decryptWithAny(existing.api_key_encrypted, getDecryptionSecrets()).plaintext;
    } catch {
      this.logger.warn('Failed to decrypt API key while auto-detecting Alibaba region');
      return null;
    }
  }

  private async detectQwenRegionOrThrow(apiKey: string): Promise<string> {
    const detected = await detectQwenRegion(apiKey);
    if (detected) return detected;

    throw new BadRequestException(
      'Could not auto-detect Alibaba region from this API key. Verify the key and try again.',
    );
  }

  /**
   * Whether an agent key may store the subscription token it reports
   * (`POST /routing/subscription-providers`). It may when the tenant has no
   * such connection yet, or to refresh one that is active and enabled for it.
   * Otherwise the key would replace a credential other keys route through, or
   * grant itself a connection the user withheld (GHSA-v8hc-7jq9-w323).
   */
  async agentMayReportSubscriptionToken(
    agentId: string,
    tenantId: string,
    provider: string,
  ): Promise<boolean> {
    // A removed connection only counts when no live one took its name: the
    // agent may not bring it back.
    const rows = await this.providerRepo.find({
      where: { tenant_id: tenantId, provider, auth_type: 'subscription', label: DEFAULT_LABEL },
    });
    const existing = rows.find((row) => !row.removed_at);
    if (!existing) return rows.length === 0;
    if (!existing.is_active || !this.enabledProviderRepo) return false;
    const grants = await this.enabledProviderRepo.count({
      where: { agent_id: agentId, tenant_provider_id: existing.id },
    });
    return grants > 0;
  }

  async registerSubscriptionProvider(
    agentId: string,
    tenantId: string,
    provider: string,
    createdByUserId?: string | null,
  ): Promise<{ isNew: boolean }> {
    if (!isSupportedSubscriptionProvider(provider)) {
      this.logger.debug(`Ignoring unsupported subscription provider registration for ${provider}`);
      return { isNew: false };
    }

    const existing = await this.providerRepo.findOne({
      where: { tenant_id: tenantId, provider, auth_type: 'subscription' },
    });

    // The report only creates a connection the tenant does not have yet. An
    // existing one is left exactly as it is: an agent key must not bring back
    // a subscription the user removed, nor enable for itself one the user kept
    // away from it. Access to it is granted from the dashboard (GHSA-v8hc-7jq9-w323).
    if (existing) return { isNew: false };
    const hasApiKey = await this.providerRepo.findOne({
      where: { tenant_id: tenantId, provider, auth_type: 'api_key', is_active: true },
    });
    if (hasApiKey) return { isNew: false };

    const record: TenantProvider = Object.assign(new TenantProvider(), {
      id: randomUUID(),
      tenant_id: tenantId,
      created_by_user_id: createdByUserId ?? null,
      provider,
      auth_type: 'subscription',
      label: DEFAULT_LABEL,
      priority: 0,
      api_key_encrypted: null,
      key_prefix: null,
      is_active: true,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    await this.providerRepo.insert(record);
    // The agent reported its own subscription: enable it there (and on the
    // Playground) only, like any connection made for one agent.
    await this.grantNewConnection(agentId, tenantId, record.id, {});
    return { isNew: true };
  }

  private async afterProviderChange(
    agentId: string | null,
    tenantId: string,
    userProviderId?: string,
    manager?: EntityManager,
  ): Promise<void> {
    if (agentId === null) {
      await this.recalculateTiersForTenant(tenantId);
    } else {
      if (userProviderId) await this.enableProviderForAgent(agentId, userProviderId, manager);
      this.routingCache.invalidateAgent(agentId);
    }
    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Flip `auth_type` on an existing `tenant_providers` row in-place without
   * deactivating it or cleaning up tier overrides. Used by custom-provider
   * renames that cross the local ↔ api_key boundary (LM Studio ↔ freeform
   * name), where going through removeProvider+upsertProvider would churn
   * tier assignments for what is visually just a name change.
   */
  async retagAuthType(
    agentId: string | null,
    tenantId: string,
    provider: string,
    nextAuthType: AuthType,
  ): Promise<void> {
    // Wrap the dedupe + flip in a transaction so a crash between the
    // collision DELETE and the retag SAVE can't leave the row set in a
    // half-updated state (losing the collision row while the source still
    // carries the old auth_type).
    const invalidated = await this.providerRepo.manager.transaction(async (manager) => {
      const txRepo = manager.getRepository(TenantProvider);
      // A removed connection stays as it is: its history keeps the type it had.
      const rows = await txRepo.find({
        where: { tenant_id: tenantId, provider, removed_at: IsNull() },
      });
      // A custom provider can hold several connections; all of them move.
      const targets = rows.filter((r) => r.auth_type !== nextAuthType && r.is_active);
      if (targets.length === 0) return false;

      for (const target of targets) {
        // Protect the unique index on (tenant_id, provider, auth_type, LOWER(label)):
        // if a row already exists for the destination auth_type with the same
        // label, the UPDATE would fail. Drop the stale destination row first.
        const collision = rows.find(
          (r) =>
            r.auth_type === nextAuthType && r.label.toLowerCase() === target.label.toLowerCase(),
        );
        if (collision) {
          await txRepo.remove(collision);
        }

        target.auth_type = nextAuthType;
        target.updated_at = new Date().toISOString();
        await txRepo.save(target);
      }
      return true;
    });

    if (invalidated) {
      if (agentId !== null) this.routingCache.invalidateAgent(agentId);
      this.routingCache.invalidateTenant(tenantId);
    }
  }

  async removeProvider(
    agentId: string | null,
    tenantId: string,
    provider: string,
    authType?: AuthType,
    label?: string,
    manager?: EntityManager,
  ): Promise<{ notifications: string[] }> {
    if (label) {
      return this.removeKeyByLabel(agentId, tenantId, provider, authType, label, manager);
    }

    // Legacy disconnect: deactivate every active key for the (provider,
    // [auth_type]) tuple. Route rows are user-controlled, so disconnect is
    // blocked until all routes pointing at the target provider/key are removed
    // explicitly through the routing UI.
    const repo = this.tenantProviderRepo(manager);
    const where: FindOptionsWhere<TenantProvider> = {
      tenant_id: tenantId,
      provider,
      is_active: true,
    };
    if (authType) where.auth_type = authType;
    const activeRows = await repo.find({ where });
    let affectedRows = activeRows;

    if (activeRows.length === 0) {
      const fallbackWhere: FindOptionsWhere<TenantProvider> = {
        tenant_id: tenantId,
        provider,
        removed_at: IsNull(),
      };
      if (authType) fallbackWhere.auth_type = authType;
      const any = await repo.findOne({ where: fallbackWhere });
      if (!any) throw new NotFoundException('Provider not found');
      affectedRows = [any];
    } else {
      await this.assertProviderRoutesNotUsed(tenantId, activeRows);
    }
    await this.markRemoved(affectedRows, manager);

    const targetAgentIds = await this.listOwnedAgentIds(tenantId);
    for (const target of targetAgentIds) {
      this.routingCache.invalidateAgent(target);
    }
    if (agentId !== null) this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);

    return { notifications: [] };
  }

  /**
   * The one way a connection goes: no credential left, no key reaches it, its
   * id and history kept. Its name is free again, since the unique index skips
   * removed rows. Erasing its history is a separate action (eraseHistory).
   */
  private async markRemoved(rows: TenantProvider[], manager?: EntityManager): Promise<void> {
    const now = new Date().toISOString();
    for (const row of rows) {
      row.is_active = false;
      row.api_key_encrypted = null;
      row.removed_at = now;
      row.updated_at = now;
    }
    const repo = this.tenantProviderRepo(manager);
    await repo.save(rows);
    await this.deleteProviderAccess(
      rows.map((row) => row.id),
      manager,
    );
    // A custom provider goes with its last connection: its name is free again,
    // and its row keeps the name of the requests it served.
    const customs = [...new Set(rows.map((row) => row.provider))].filter((provider) =>
      provider.startsWith('custom:'),
    );
    if (customs.length === 0) return;
    await repo.query(
      `UPDATE "custom_providers" cp SET "removed_at" = $1
        WHERE cp."tenant_id" = $2 AND 'custom:' || cp."id" = ANY($3) AND cp."removed_at" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "tenant_providers" tp
            WHERE tp."tenant_id" = cp."tenant_id" AND tp."provider" = 'custom:' || cp."id"
              AND tp."removed_at" IS NULL)`,
      [now, rows[0].tenant_id, customs],
    );
  }

  /**
   * Removes one connection. The caller has already settled the routes that
   * used it (ModelImpactService), so no route check runs here.
   */
  async removeConnection(
    tenantId: string,
    connection: TenantProvider,
    manager?: EntityManager,
  ): Promise<void> {
    await this.markRemoved([connection], manager);
    await this.renumberPriorities(tenantId, connection.provider, connection.auth_type, manager);
    for (const agentId of await this.listOwnedAgentIds(tenantId)) {
      this.routingCache.invalidateAgent(agentId);
    }
    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Once a removal is committed: a route that named the removed connection
   * goes back to any connection of its provider.
   */
  releaseLabel(tenantId: string, connection: TenantProvider): Promise<void> {
    return this.relabelOverrides(
      tenantId,
      connection.provider,
      connection.auth_type,
      connection.label,
      null,
    );
  }

  /** Deletes the attempts a removed connection served, and the connection itself. */
  async eraseHistory(tenantId: string, connection: TenantProvider): Promise<void> {
    await this.agentMessageRepo().delete({
      tenant_id: tenantId,
      tenant_provider_id: connection.id,
    });
    await this.tenantProviderRepo().delete({ id: connection.id, tenant_id: tenantId });
  }

  /** Resolve the ids of every non-deleted agent the tenant owns. */
  async listOwnedAgentIds(tenantId: string): Promise<string[]> {
    return (await this.listOwnedAgentRouteTargets(tenantId)).map((agent) => agent.id);
  }

  private async listOwnedAgentRouteTargets(tenantId: string): Promise<OwnedAgentRouteTarget[]> {
    const agents = await this.agentRepo
      .createQueryBuilder('a')
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.deleted_at IS NULL')
      .select(['a.id AS id', 'a.name AS name', 'a.display_name AS display_name'])
      .getRawMany<{ id: string; name: string | null; display_name: string | null }>();
    return agents.map((agent) => {
      const displayName = agent.display_name?.trim();
      const name = agent.name?.trim();
      return {
        id: agent.id,
        name: displayName || name || agent.id,
      };
    });
  }

  private async assertProviderRoutesNotUsed(
    tenantId: string,
    providerRows: TenantProvider[],
  ): Promise<void> {
    if (providerRows.length === 0) return;

    const first = await this.findFirstProviderRouteReference(tenantId, providerRows);
    if (!first) return;

    throw new ConflictException(
      `Cannot disconnect provider while its models are assigned to routing. ` +
        `Update routing first (agent "${first.agentName}", ${first.surface} ${first.name}, ` +
        `${first.position}: ${first.model}).`,
    );
  }

  private async findFirstProviderRouteReference(
    tenantId: string,
    providerRows: TenantProvider[],
  ): Promise<ProviderRouteReference | null> {
    const agents = await this.listOwnedAgentRouteTargets(tenantId);
    if (agents.length === 0) return null;

    const agentIds = agents.map((agent) => agent.id);
    const agentNamesById = new Map(agents.map((agent) => [agent.id, agent.name]));
    const enabledIdsByAgent = await this.listEnabledProviderIdsByAgent(agentIds);
    const providerRowsForAgent = (agentId: string) => {
      if (!enabledIdsByAgent) return providerRows;
      const enabled = enabledIdsByAgent.get(agentId);
      if (!enabled || enabled.size === 0) return [];
      return providerRows.filter((row) => enabled.has(row.id));
    };
    const agentName = (agentId: string) => agentNamesById.get(agentId) ?? agentId;

    const tiers = await this.tierRepo.find({ where: { agent_id: In(agentIds) } });
    for (const tier of tiers) {
      const match = this.findProviderRouteReferenceInRoutes(
        agentName(tier.agent_id),
        'tier',
        tier.tier,
        tier.override_route,
        tier.fallback_routes,
        providerRowsForAgent(tier.agent_id),
      );
      if (match) return match;
    }

    const specificityRows = await this.specificityRepo.find({
      where: { agent_id: In(agentIds), is_active: true },
    });
    for (const row of specificityRows) {
      const match = this.findProviderRouteReferenceInRoutes(
        agentName(row.agent_id),
        'specificity',
        row.category,
        row.override_route,
        row.fallback_routes,
        providerRowsForAgent(row.agent_id),
      );
      if (match) return match;
    }

    const headerTiers = await this.headerTierRepo.find({
      where: { agent_id: In(agentIds), enabled: true },
    });
    for (const tier of headerTiers) {
      const match = this.findProviderRouteReferenceInRoutes(
        agentName(tier.agent_id),
        'header',
        tier.name,
        tier.override_route,
        tier.fallback_routes,
        providerRowsForAgent(tier.agent_id),
      );
      if (match) return match;
    }

    return null;
  }

  private async listEnabledProviderIdsByAgent(
    agentIds: string[],
  ): Promise<Map<string, Set<string>> | null> {
    if (!this.enabledProviderRepo) return null;
    const rows = await this.enabledProviderRepo.find({ where: { agent_id: In(agentIds) } });
    const byAgent = new Map<string, Set<string>>();
    for (const row of rows) {
      const enabled = byAgent.get(row.agent_id) ?? new Set<string>();
      enabled.add(row.tenant_provider_id);
      byAgent.set(row.agent_id, enabled);
    }
    return byAgent;
  }

  private findProviderRouteReferenceInRoutes(
    agentName: string,
    surface: ProviderRouteReference['surface'],
    name: string,
    overrideRoute: ModelRoute | null,
    fallbackRoutes: ModelRoute[] | null,
    providerRows: TenantProvider[],
  ): ProviderRouteReference | null {
    if (providerRows.length === 0) return null;
    if (this.routeBelongsToProviderRows(overrideRoute, providerRows)) {
      return {
        agentName,
        surface,
        name,
        model: overrideRoute!.model,
        position: 'primary',
      };
    }

    for (const [i, fallback] of (fallbackRoutes ?? []).entries()) {
      if (!this.routeBelongsToProviderRows(fallback, providerRows)) continue;
      return {
        agentName,
        surface,
        name,
        model: fallback.model,
        position: `fallback ${i + 1}`,
      };
    }
    return null;
  }

  private routeBelongsToProviderRows(route: ModelRoute | null, rows: TenantProvider[]): boolean {
    if (!route) return false;
    return rows.some((row) => this.routeBelongsToProviderRow(route, row));
  }

  private routeBelongsToProviderRow(route: ModelRoute, row: TenantProvider): boolean {
    const providerName = row.provider.toLowerCase();
    const rowLabel = (row.label ?? DEFAULT_LABEL).toLowerCase();
    const routeProvider = route.provider?.toLowerCase();

    if (routeProvider) {
      if (routeProvider !== providerName) return false;
      if (route.authType && route.authType !== row.auth_type) return false;

      const routeLabel = route.keyLabel?.toLowerCase();
      if (routeLabel) return routeLabel === rowLabel;
      return row.priority === 0;
    }

    if (route.authType && route.authType !== row.auth_type) return false;
    const routeLabel = route.keyLabel?.toLowerCase();
    if (routeLabel) return routeLabel === rowLabel;
    if (row.priority !== 0) return false;

    const model = route.model.toLowerCase();
    if (model.startsWith(`${providerName}/`)) return true;
    if (
      Array.isArray(row.cached_models) &&
      row.cached_models.some((cached) => cached.id.toLowerCase() === model)
    ) {
      return true;
    }
    const pricing = this.pricingCache.getByModel(route.model)?.provider.toLowerCase();
    return pricing === providerName;
  }

  /**
   * Delete a single labeled key from a provider's chain. If it was the last
   * key for the (agent, provider, auth_type) tuple, falls through to the
   * existing whole-provider teardown. Routes pinned to an active key block
   * deletion; inactive keys are already disconnected, so deleting them clears
   * stale label pins and removes the row.
   */
  private async removeKeyByLabel(
    agentId: string | null,
    tenantId: string,
    provider: string,
    authType: AuthType | undefined,
    label: string,
    manager?: EntityManager,
  ): Promise<{ notifications: string[] }> {
    const repo = this.tenantProviderRepo(manager);
    // A removed connection is history: no label reaches it any more.
    const where: FindOptionsWhere<TenantProvider> = {
      tenant_id: tenantId,
      provider,
      removed_at: IsNull(),
    };
    if (authType) where.auth_type = authType;
    const matching = await repo.find({ where });
    if (matching.length === 0) throw new NotFoundException('Provider not found');

    const target = matching.find((r) => r.label.toLowerCase() === label.toLowerCase());
    if (!target) throw new NotFoundException('Provider key not found');

    if (!target.is_active) {
      await this.relabelOverrides(tenantId, provider, target.auth_type, target.label, null);
      await this.markRemoved([target], manager);
      await this.renumberPriorities(tenantId, provider, target.auth_type, manager);
      if (agentId !== null) this.routingCache.invalidateAgent(agentId);
      this.routingCache.invalidateTenant(tenantId);
      return { notifications: [] };
    }

    const stillHasOtherKeys = matching.some(
      (r) => r.id !== target.id && r.is_active && isManifestUsableProvider(r),
    );

    if (!stillHasOtherKeys) {
      // Last key — delegate to the no-label path. We pass authType through so
      // the lookup matches what we just deleted.
      return this.removeProvider(agentId, tenantId, provider, target.auth_type, undefined, manager);
    }

    await this.assertProviderRoutesNotUsed(tenantId, [target]);
    await this.markRemoved([target], manager);
    await this.renumberPriorities(tenantId, provider, target.auth_type, manager);
    if (agentId !== null) this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);
    return { notifications: [] };
  }

  async deactivateAllProviders(agentId: string, tenantId: string): Promise<void> {
    const activeProviders = await this.providerRepo.find({
      where: { tenant_id: tenantId, is_active: true },
    });
    await this.assertProviderRoutesNotUsed(tenantId, activeProviders);

    await this.providerRepo.update(
      { tenant_id: tenantId },
      { is_active: false, updated_at: new Date().toISOString() },
    );
    await this.deleteProviderAccess(activeProviders.map((provider) => provider.id));
    // The deactivation is tenant-wide, so every owned agent's routing cache is
    // stale — not just the agent whose page triggered it.
    for (const ownedAgentId of await this.listOwnedAgentIds(tenantId)) {
      this.routingCache.invalidateAgent(ownedAgentId);
    }
    this.routingCache.invalidateAgent(agentId);
    this.routingCache.invalidateTenant(tenantId);
  }

  private async cleanupUnsupportedSubscriptionProviders(tenantId: string): Promise<void> {
    const activeProviders = await this.providerRepo.find({
      where: { tenant_id: tenantId, is_active: true },
    });
    const unsupported = activeProviders.filter(
      (record) => record.auth_type === 'subscription' && !isManifestUsableProvider(record),
    );
    if (unsupported.length === 0) return;

    const now = new Date().toISOString();
    for (const record of unsupported) {
      record.is_active = false;
      record.updated_at = now;
    }
    await this.providerRepo.save(unsupported);

    this.routingCache.invalidateTenant(tenantId);
  }

  /**
   * Update tier_assignments and specificity_assignments rows that reference a
   * specific provider key by label. Pass `nextLabel = null` to clear the
   * binding (used when the key is deleted — the assignment then resolves to
   * the new primary key).
   */
  private async relabelOverrides(
    tenantId: string,
    provider: string,
    authType: AuthType,
    previousLabel: string,
    nextLabel: string | null,
  ): Promise<void> {
    const providerLower = provider.toLowerCase();
    const previousLower = previousLabel.toLowerCase();
    // Scope a route match to the (provider, authType) tuple so renaming one
    // provider's "Default" key doesn't accidentally rewrite another provider's
    // pinned label that happens to share the same string. Cubic flagged this
    // as P1 — keep it tight.
    const routeMatchesKey = (route: ModelRoute | null): boolean => {
      if (!route) return false;
      if (!route.keyLabel) return false;
      if (route.keyLabel.toLowerCase() !== previousLower) return false;
      if (route.provider.toLowerCase() !== providerLower) return false;
      if (route.authType !== authType) return false;
      return true;
    };
    const replaceKeyLabel = (route: ModelRoute): ModelRoute => ({
      ...route,
      keyLabel: nextLabel ?? null,
    });

    // Keys are tenant-global: a rename must rewrite pinned routes on every
    // agent the tenant owns, not just the one whose page triggered it. Stale
    // labels make the proxy silently fall back to the first key by priority.
    const mutatedAgentIds = new Set<string>();
    const ownedAgentIds = await this.listOwnedAgentIds(tenantId);
    if (ownedAgentIds.length === 0) return;
    const tiers = await this.tierRepo.find({ where: { agent_id: In(ownedAgentIds) } });
    const tiersToSave: TierAssignment[] = [];
    const now = new Date().toISOString();
    for (const t of tiers) {
      let mutated = false;
      if (routeMatchesKey(t.override_route)) {
        t.override_route = replaceKeyLabel(t.override_route!);
        mutated = true;
      }
      if (t.fallback_routes && t.fallback_routes.some(routeMatchesKey)) {
        t.fallback_routes = t.fallback_routes.map((r) =>
          routeMatchesKey(r) ? replaceKeyLabel(r) : r,
        );
        mutated = true;
      }
      if (mutated) {
        t.updated_at = now;
        tiersToSave.push(t);
        mutatedAgentIds.add(t.agent_id);
      }
    }
    if (tiersToSave.length > 0) await this.tierRepo.save(tiersToSave);

    // Specificity rows carry the same shape — relabel both override_route and
    // fallback_routes. Cubic flagged P2: skipping specificity fallbacks left
    // stale key-label pins behind, which then misrouted next time the
    // specificity rule fired.
    const specs = await this.specificityRepo.find({ where: { agent_id: In(ownedAgentIds) } });
    const specsToSave: SpecificityAssignment[] = [];
    for (const s of specs) {
      let mutated = false;
      if (routeMatchesKey(s.override_route)) {
        s.override_route = replaceKeyLabel(s.override_route!);
        mutated = true;
      }
      if (s.fallback_routes && s.fallback_routes.some(routeMatchesKey)) {
        s.fallback_routes = s.fallback_routes.map((r) =>
          routeMatchesKey(r) ? replaceKeyLabel(r) : r,
        );
        mutated = true;
      }
      if (mutated) {
        s.updated_at = now;
        specsToSave.push(s);
        mutatedAgentIds.add(s.agent_id);
      }
    }
    if (specsToSave.length > 0) await this.specificityRepo.save(specsToSave);

    // Custom (header) tiers carry the same ModelRoute shape. They were
    // omitted here originally, so disconnecting one account out of several
    // (or renaming a key) left header-tier routes pinned to a label that no
    // longer exists — the account chip then renders blank. Relabel them too.
    const headerTiers = await this.headerTierRepo.find({ where: { tenant_id: tenantId } });
    const headerTiersToSave: HeaderTier[] = [];
    for (const h of headerTiers) {
      let mutated = false;
      if (routeMatchesKey(h.override_route)) {
        h.override_route = replaceKeyLabel(h.override_route!);
        mutated = true;
      }
      if (h.fallback_routes && h.fallback_routes.some(routeMatchesKey)) {
        h.fallback_routes = h.fallback_routes.map((r) =>
          routeMatchesKey(r) ? replaceKeyLabel(r) : r,
        );
        mutated = true;
      }
      if (mutated) {
        h.updated_at = now;
        headerTiersToSave.push(h);
        mutatedAgentIds.add(h.agent_id);
      }
    }
    if (headerTiersToSave.length > 0) await this.headerTierRepo.save(headerTiersToSave);

    // invalidateTenant() doesn't clear per-agent tier caches, so flush every
    // agent whose rows were rewritten or stale routes would keep serving.
    for (const id of mutatedAgentIds) this.routingCache.invalidateAgent(id);
  }

  private async renumberPriorities(
    tenantId: string,
    provider: string,
    authType: AuthType,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = this.tenantProviderRepo(manager);
    const allRows = await repo.find({
      where: { tenant_id: tenantId, provider, auth_type: authType },
      order: { priority: 'ASC' },
    });
    // Only contiguous-renumber active rows. Inactive rows are deactivated
    // history; their priorities don't affect the user-visible chain and we
    // don't want to "re-promote" a dormant key by collapsing the index.
    const rows = allRows.filter((r) => r.is_active);
    const now = new Date().toISOString();
    let changed = false;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].priority !== i) {
        rows[i].priority = i;
        rows[i].updated_at = now;
        changed = true;
      }
    }
    if (changed) await repo.save(rows);
  }

  private normalizeLabel(label: string | undefined, authType: AuthType): string | undefined {
    if (label === undefined) return undefined;
    const trimmed = label.trim();
    if (trimmed.length === 0) {
      throw new BadRequestException('Key name must not be empty');
    }
    // Local providers (Ollama, LM Studio) don't store credentials, so a
    // multi-key chain has no semantic meaning — keep them at one row.
    if (authType === 'local' && trimmed.toLowerCase() !== DEFAULT_LABEL.toLowerCase()) {
      throw new BadRequestException(
        `Custom key names are not supported for local providers (got auth_type=${authType})`,
      );
    }
    this.assertLabelLooksValid(trimmed);
    return trimmed;
  }

  private assertLabelLooksValid(label: string): void {
    if (label.length === 0) {
      throw new BadRequestException('Key name must not be empty');
    }
    if (label.length > MAX_LABEL_LENGTH) {
      throw new BadRequestException(`Key name must be at most ${MAX_LABEL_LENGTH} characters`);
    }
  }

  private decryptOrNull(encrypted: string): string | null {
    try {
      return decryptWithAny(encrypted, getDecryptionSecrets()).plaintext;
    } catch {
      return null;
    }
  }

  private nextPriority(existing: TenantProvider[]): number {
    const active = existing.filter((r) => r.is_active);
    if (active.length === 0) return 0;
    return Math.max(...active.map((r) => r.priority)) + 1;
  }

  /**
   * Returns a unique label for a new OAuth key. If no row exists yet for this
   * (user, provider, subscription) tuple, returns undefined so the caller
   * falls through to the legacy single-key upsert (creating "Default"). When
   * a "Default" row already exists, returns "Key 2", "Key 3", etc.
   * Signing in again to a connection passes its label as `again`: the new
   * tokens then go to that row, as long as it is still connected.
   */
  async nextOAuthLabel(
    tenantId: string,
    provider: string,
    again?: string,
  ): Promise<string | undefined> {
    const existing = await this.providerRepo.find({
      where: {
        tenant_id: tenantId,
        provider,
        auth_type: 'subscription' as AuthType,
        is_active: true,
      },
    });
    if (existing.length === 0) return undefined;
    const renewed = again && existing.find((r) => r.label.toLowerCase() === again.toLowerCase());
    if (renewed) return renewed.label;
    const lower = new Set(existing.map((r) => r.label.toLowerCase()));
    for (let n = existing.length + 1; n < 100; n++) {
      const candidate = `Key ${n}`;
      if (!lower.has(candidate.toLowerCase())) return candidate;
    }
    return `Key ${existing.length + 1}`;
  }
}
