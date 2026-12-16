import {
  BadRequestException,
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Agent } from '../../entities/agent.entity';
import { RoutingCacheService } from '../../routing/routing-core/routing-cache.service';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import {
  trimAllowedLabelValues,
  trimLabelValues,
  validateAllowedLabels,
  validateLabels,
  applyToolLabel,
  categoryForPlatform,
  platformFromToolLabel,
  type AllowedLabels,
  type Labels,
} from 'manifest-shared';
import { TenantLabelsService } from '../../labels/tenant-labels.service';
import { keyLabelsError } from '../../labels/key-labels';
import { ApiKeyGeneratorService } from '../../otlp/services/api-key.service';
import { ProviderService } from '../../routing/routing-core/provider.service';
import { Tenant } from '../../entities/tenant.entity';

/** The name of the key every new account starts with (C10). */
export const DEFAULT_KEY_NAME = 'default';

/** A default key created by ensureDefaultKey, with its secret shown once. */
export interface DefaultKey {
  agent: {
    id: string;
    name: string;
    display_name: string;
    agent_category: null;
    agent_platform: null;
    labels: Labels;
  };
  apiKey: string;
}

function sameLabels(a: Labels, b: Labels): boolean {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => b[name] === a[name]);
}

function fieldError(field: string, error: string | null): string | null {
  return error === null ? null : `${field}: ${error}`;
}

/** What PATCH /agents/:agentName may change, all applied in one transaction. */
export interface KeyChanges {
  rename?: { name: string; displayName: string };
  agent_category?: string;
  agent_platform?: string;
  labels?: Labels;
  allowed_labels?: AllowedLabels;
}

@Injectable()
export class AgentLifecycleService {
  constructor(
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
    private readonly dataSource: DataSource,
    private readonly routingCache: RoutingCacheService,
    private readonly otlpAuthGuard: AgentKeyAuthGuard,
    private readonly tenantLabels: TenantLabelsService,
    private readonly apiKeys: ApiKeyGeneratorService,
    private readonly providers: ProviderService,
  ) {}

  /**
   * Give a new account its "default" key (C10), once. In one transaction that
   * holds the tenant row locked, so concurrent calls for one tenant create one
   * key: when the tenant has any key besides the Playground, live or deleted,
   * nothing is created and null comes back, so a deleted default key is never
   * recreated. Otherwise the key "default" is created with no tool, no label,
   * Autofix inheriting the mode default and recording on, and every provider
   * the tenant connected is enabled for it, as POST /agents does.
   */
  async ensureDefaultKey(tenantId: string, userId: string | null): Promise<DefaultKey | null> {
    // Read the tenant's providers before taking the lock. Inside the
    // transaction every query goes through its manager: a pool read there
    // would wait for a free connection while parallel callers hold the pool
    // waiting on the lock, and none of them would ever finish (S7-M2).
    const providerIds = (await this.providers.getProviders(tenantId)).map((p) => p.id);
    const created = await this.dataSource.transaction(async (manager) => {
      await manager
        .getRepository(Tenant)
        .createQueryBuilder('t')
        .setLock('pessimistic_write')
        .where('t.id = :tenantId', { tenantId })
        .getOne();
      const existing = await manager
        .getRepository(Agent)
        .createQueryBuilder('a')
        .where('a.tenant_id = :tenantId', { tenantId })
        .andWhere('a.is_playground = false')
        .getCount();
      if (existing > 0) return null;

      const result = await this.apiKeys.onboardAgent(
        {
          tenantId,
          ownerUserId: userId,
          agentName: DEFAULT_KEY_NAME,
          displayName: DEFAULT_KEY_NAME,
          recordMessages: true,
          labels: {},
        },
        manager,
      );
      for (const providerId of providerIds) {
        await this.providers.enableProviderForAgent(result.agentId, providerId, manager);
      }
      return result;
    });
    if (!created) return null;
    // Provider rows were written inside the transaction; drop the routing
    // caches again now that they are visible to every reader.
    this.routingCache.invalidateAgent(created.agentId);
    this.routingCache.invalidateTenant(tenantId);
    return {
      agent: {
        id: created.agentId,
        name: DEFAULT_KEY_NAME,
        display_name: DEFAULT_KEY_NAME,
        agent_category: null,
        agent_platform: null,
        labels: created.labels,
      },
      apiKey: created.apiKey,
    };
  }

  async findAgentInfo(
    tenantId: string | null,
    agentName: string,
  ): Promise<{
    agent_name: string;
    display_name: string;
    agent_category: string | null;
    agent_platform: string | null;
    labels: Labels;
    allowed_labels: AllowedLabels;
  } | null> {
    const agent = await this.findAgentByTenant(tenantId, agentName);
    if (!agent) return null;
    return {
      agent_name: agent.name,
      display_name: agent.display_name ?? agent.name,
      agent_category: agent.agent_category ?? null,
      agent_platform: agent.agent_platform ?? null,
      labels: agent.labels ?? {},
      allowed_labels: agent.allowed_labels ?? {},
    };
  }

  /**
   * Replace a key's labels and/or restriction map. A label the key carries for
   * a restricted name must be in that name's allowed list (C5), or nothing is
   * saved. Only the fields sent are written. The new labels apply from the
   * key's next request: the proxy guard reads them on every request (C15).
   */
  async updateLabels(
    tenantId: string | null,
    agentName: string,
    fields: { labels?: Labels; allowed_labels?: AllowedLabels },
  ): Promise<{ labels: Labels; allowed_labels: AllowedLabels }> {
    const { labels, allowed_labels } = await this.updateKey(tenantId, agentName, fields);
    return { labels, allowed_labels };
  }

  /**
   * PATCH /agents/:agentName. Renames the key, changes its type and replaces
   * its labels and/or restriction map in one transaction, on the key row
   * locked FOR UPDATE. The label rules (C2, C5) are checked against the locked
   * row before any write, so a refused label leaves the name and type as they
   * were, and a concurrent label change of the field not sent is kept.
   */
  async updateKey(
    tenantId: string | null,
    agentName: string,
    changes: KeyChanges,
  ): Promise<{
    labels: Labels;
    allowed_labels: AllowedLabels;
    notice: string | null;
    /** Set when the labels sent moved the key's tool (S9-D6). */
    derived: { agent_platform: string; agent_category: string | null } | null;
  }> {
    if (!tenantId) throw new NotFoundException(`Agent "${agentName}" not found`);
    return this.dataSource.transaction(async (manager) => {
      const agent = await manager
        .getRepository(Agent)
        .createQueryBuilder('a')
        .setLock('pessimistic_write')
        .where('a.tenant_id = :tenantId', { tenantId })
        .andWhere('a.name = :agentName', { agentName })
        .andWhere('a.deleted_at IS NULL')
        .andWhere('a.is_playground = false')
        .getOne();
      if (!agent) throw new NotFoundException(`Agent "${agentName}" not found`);

      const labelsSent = changes.labels !== undefined;
      const allowedSent = changes.allowed_labels !== undefined;
      // The DTO refuses these too; this keeps every caller (CLI, MCP) on the
      // same rule, so a null map is a 400 that names the field, never a 500.
      const shapeError =
        (labelsSent && fieldError('labels', validateLabels(changes.labels))) ||
        (allowedSent &&
          fieldError('allowed_labels', validateAllowedLabels(changes.allowed_labels)));
      if (shapeError) throw new BadRequestException(shapeError);
      const sentLabels = labelsSent ? trimLabelValues(changes.labels!) : (agent.labels ?? {});
      const { labels, notice } = this.labelsForTool(
        agent,
        sentLabels,
        labelsSent,
        changes.agent_platform,
      );
      const labelsChanged = labelsSent || !sameLabels(labels, agent.labels ?? {});
      const allowed = allowedSent
        ? trimAllowedLabelValues(changes.allowed_labels!)
        : (agent.allowed_labels ?? {});
      if (labelsChanged || allowedSent) {
        const error = keyLabelsError(agent.name, labels, allowed);
        if (error) throw new BadRequestException(error);
      }

      if (changes.rename) {
        await this.renameWithin(
          manager,
          agent,
          agentName,
          changes.rename.name,
          changes.rename.displayName,
        );
      }

      const derived = this.toolFromLabels(agent, labels, labelsSent, changes);
      const update: Record<string, unknown> = {};
      if (changes.agent_category !== undefined) update['agent_category'] = changes.agent_category;
      if (changes.agent_platform !== undefined) update['agent_platform'] = changes.agent_platform;
      if (derived) {
        update['agent_platform'] = derived.agent_platform;
        if (changes.agent_category === undefined) {
          update['agent_category'] = derived.agent_category;
        }
      }
      if (labelsChanged) update['labels'] = labels;
      if (allowedSent) update['allowed_labels'] = allowed;
      if (Object.keys(update).length > 0) {
        await manager
          .createQueryBuilder()
          .update('agents')
          .set(update)
          .where('id = :id', { id: agent.id })
          .execute();
      }
      if (labelsChanged) await this.tenantLabels.upsert(agent.tenant_id, labels, manager);
      return { labels, allowed_labels: allowed, notice, derived };
    });
  }

  /**
   * The other direction of {@link labelsForTool} (S9-D6): labels sent with
   * tool: <known platform> move the key's tool to it, unless the request
   * sets the tool itself (that request writes the label instead, so the two
   * never fight). An unknown value is only a label, and removing the label
   * leaves the tool as it is. The category follows unless the request sets it.
   */
  private toolFromLabels(
    agent: Agent,
    labels: Labels,
    labelsSent: boolean,
    changes: KeyChanges,
  ): { agent_platform: string; agent_category: string | null } | null {
    if (!labelsSent || changes.agent_platform !== undefined) return null;
    const platform = platformFromToolLabel(labels);
    if (!platform || platform === agent.agent_platform) return null;
    return {
      agent_platform: platform,
      agent_category: changes.agent_category ?? categoryForPlatform(platform),
    };
  }

  /**
   * Picking a tool writes the label tool: <platform> (C11). Labels sent in the
   * same request keep the tool they name. Otherwise a new tool moves the label
   * to it, and the same tool only adds the label when the key has none, so a
   * tool value the user typed by hand stays. A key that already holds 10
   * labels keeps the tool without the label, with a notice (LEAD-D22).
   */
  private labelsForTool(
    agent: Agent,
    labels: Labels,
    labelsSent: boolean,
    platform: string | undefined,
  ): { labels: Labels; notice: string | null } {
    if (!platform) return { labels, notice: null };
    if (labelsSent) return applyToolLabel(labels, platform);
    return applyToolLabel(labels, platform, platform !== agent.agent_platform);
  }

  async deleteAgent(tenantId: string | null, agentName: string): Promise<void> {
    const agent = await this.findAgentByTenant(tenantId, agentName);

    if (!agent) {
      throw new NotFoundException(`Agent "${agentName}" not found`);
    }

    const { id: agentId } = agent;

    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .update('agents')
        .set({ deleted_at: () => 'NOW()', is_active: false })
        .where('id = :id', { id: agentId })
        .execute();

      // Disable the OTLP key so old credentials stop ingesting against the
      // soft-deleted agent (decision: reject 401 on deleted-agent keys).
      await manager
        .createQueryBuilder()
        .update('agent_api_keys')
        .set({ is_active: false })
        .where('agent_id = :id', { id: agentId })
        .execute();
    });

    this.routingCache.invalidateAgent(agentId);
    this.otlpAuthGuard.clearCache();
  }

  private async findAgentByTenant(tenantId: string | null, agentName: string) {
    // No tenant yet (fresh account) → no agents.
    if (!tenantId) return null;
    return this.agentRepo
      .createQueryBuilder('a')
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :agentName', { agentName })
      .andWhere('a.deleted_at IS NULL')
      .andWhere('a.is_playground = false')
      .getOne();
  }

  async updateAgentType(
    tenantId: string | null,
    agentName: string,
    fields: { agent_category?: string; agent_platform?: string },
  ): Promise<void> {
    const agent = await this.findAgentByTenant(tenantId, agentName);
    if (!agent) throw new NotFoundException(`Agent "${agentName}" not found`);

    const update: Record<string, unknown> = {};
    if (fields.agent_category !== undefined) update['agent_category'] = fields.agent_category;
    if (fields.agent_platform !== undefined) update['agent_platform'] = fields.agent_platform;
    if (Object.keys(update).length === 0) return;

    await this.agentRepo
      .createQueryBuilder()
      .update('agents')
      .set(update)
      .where('id = :id', { id: agent.id })
      .execute();
  }

  async renameAgent(
    tenantId: string | null,
    currentName: string,
    newName: string,
    displayName?: string,
  ): Promise<void> {
    const agent = await this.findAgentByTenant(tenantId, currentName);

    if (!agent) {
      throw new NotFoundException(`Agent "${currentName}" not found`);
    }

    // If only display_name changes (same slug), short-circuit
    if (newName === currentName) {
      if (displayName !== undefined) {
        await this.agentRepo
          .createQueryBuilder()
          .update('agents')
          .set({ display_name: displayName })
          .where('id = :id', { id: agent.id })
          .execute();
      }
      return;
    }

    await this.assertNameFree(this.agentRepo, agent.tenant_id, newName);
    await this.dataSource.transaction((manager) =>
      this.renameRows(manager, agent, currentName, newName, displayName),
    );
  }

  /** Rename inside the caller's transaction: same rules as renameAgent. */
  private async renameWithin(
    manager: EntityManager,
    agent: Agent,
    currentName: string,
    newName: string,
    displayName: string,
  ): Promise<void> {
    if (newName === currentName) {
      await manager
        .createQueryBuilder()
        .update('agents')
        .set({ display_name: displayName })
        .where('id = :id', { id: agent.id })
        .execute();
      return;
    }
    await this.assertNameFree(manager.getRepository(Agent), agent.tenant_id, newName);
    await this.renameRows(manager, agent, currentName, newName, displayName);
  }

  private async assertNameFree(
    agents: Repository<Agent>,
    tenantId: string,
    newName: string,
  ): Promise<void> {
    const duplicate = await agents
      .createQueryBuilder('a')
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :newName', { newName })
      .andWhere('a.deleted_at IS NULL')
      .getOne();

    if (duplicate) {
      throw new ConflictException(`Agent "${newName}" already exists`);
    }
  }

  private async renameRows(
    manager: EntityManager,
    agent: Agent,
    currentName: string,
    newName: string,
    displayName?: string,
  ): Promise<void> {
    const agentUpdate: Record<string, unknown> = { name: newName };
    if (displayName !== undefined) agentUpdate['display_name'] = displayName;

    await manager
      .createQueryBuilder()
      .update('agents')
      .set(agentUpdate)
      .where('id = :id', { id: agent.id })
      .execute();

    // Scope all denormalised agent_name columns by tenant_id so we don't
    // rewrite rows belonging to other tenants that happen to share the slug.
    // Only key rules carry an agent_name: a label rule targets its pair and
    // never follows a key rename (C6).
    const tenantScoped = ['agent_messages', 'requests', 'notification_rules'] as const;
    await Promise.all(
      tenantScoped.map((table) =>
        manager
          .createQueryBuilder()
          .update(table)
          .set({ agent_name: newName })
          .where(
            table === 'notification_rules'
              ? `tenant_id = :tenantId AND agent_name = :currentName AND target_type = 'agent'`
              : 'tenant_id = :tenantId AND agent_name = :currentName',
            { tenantId: agent.tenant_id, currentName },
          )
          .execute(),
      ),
    );

    // notification_logs has no tenant_id; scope by rule_id of rules that
    // belong to this tenant. notification_rules were already renamed above,
    // so we still match the target rules via tenant_id + the NEW name.
    await manager.query(
      `UPDATE notification_logs SET agent_name = $1
       WHERE rule_id IN (
         SELECT id FROM notification_rules
         WHERE tenant_id = $2 AND agent_name = $1 AND target_type = 'agent'
       )`,
      [newName, agent.tenant_id],
    );
  }
}
