import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { Agent } from '../../entities/agent.entity';
import { AgentApiKey } from '../../entities/agent-api-key.entity';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { AgentMcpServerAccess } from '../../entities/agent-mcp-server.entity';
import { TierAssignment } from '../../entities/tier-assignment.entity';
import { SpecificityAssignment } from '../../entities/specificity-assignment.entity';
import { HeaderTier } from '../../entities/header-tier.entity';
import { hashKey, keyPrefix } from '../../common/utils/hash.util';
import { encrypt, getEncryptionSecret } from '../../common/utils/crypto.util';
import { sqlNow } from '../../common/utils/postgres-sql';
import { API_KEY_PREFIX } from '../../common/constants/api-key.constants';
import { RoutingCacheService } from '../../routing/routing-core/routing-cache.service';
import { TenantTagsService } from '../../tags/tenant-tags.service';
import type { Tags } from 'manifest-shared';
import { AutofixStatsService } from './autofix-stats.service';
import {
  copyEnabledProviders,
  copyHeaderTiers,
  copyMcpServerAccess,
  copyModelParams,
  copySpecificity,
  copyTierAssignments,
  findCopyableModelParams,
} from './agent-duplication-copies';

export interface DuplicateAgentSummary {
  providers: number;
  tierAssignments: number;
  specificityAssignments: number;
  headerTiers: number;
  modelParams: number;
  /** MCP servers that are on for the key. */
  mcpServers: number;
  /** The key's tags: the copy's requests count against the same tag limits. */
  tags: number;
}

export interface DuplicateAgentResult {
  agentId: string;
  agentName: string;
  displayName: string;
  apiKey: string;
  copied: DuplicateAgentSummary;
}

@Injectable()
export class AgentDuplicationService {
  constructor(
    @InjectRepository(Agent) private readonly agentRepo: Repository<Agent>,
    private readonly dataSource: DataSource,
    private readonly routingCache: RoutingCacheService,
    private readonly tenantTags: TenantTagsService,
    private readonly autofixStats: AutofixStatsService,
  ) {}

  private generateOtlpKey(): string {
    return API_KEY_PREFIX + randomBytes(32).toString('base64url');
  }

  private async findOwnedAgent(tenantId: string | null, agentName: string): Promise<Agent | null> {
    // No tenant yet (fresh account) → no agents.
    if (!tenantId) return null;
    return (
      this.agentRepo
        .createQueryBuilder('a')
        .where('a.tenant_id = :tenantId', { tenantId })
        .andWhere('a.name = :agentName', { agentName })
        .andWhere('a.deleted_at IS NULL')
        // Exclude the reserved Playground agent — it cannot be cloned or used as a
        // duplication source (it has no API key and is tenant-singleton).
        .andWhere('a.is_playground = false')
        .getOne()
    );
  }

  async getCopySummary(
    tenantId: string | null,
    sourceName: string,
  ): Promise<DuplicateAgentSummary> {
    const source = await this.findOwnedAgent(tenantId, sourceName);
    if (!source) throw new NotFoundException(`Key "${sourceName}" not found`);

    const [providers, tierAssignments, specificityAssignments, headerTiers, mcpServers] =
      await Promise.all([
        // Providers (including custom providers) are tenant-global; access is the
        // agent_enabled_providers row, so the copyable unit is the enabled-provider count,
        // not the credential rows.
        this.dataSource
          .getRepository(AgentEnabledProvider)
          .count({ where: { agent_id: source.id } }),
        this.dataSource.getRepository(TierAssignment).count({ where: { agent_id: source.id } }),
        this.dataSource
          .getRepository(SpecificityAssignment)
          .count({ where: { agent_id: source.id } }),
        this.dataSource
          .getRepository(HeaderTier)
          .find({ where: { agent_id: source.id }, select: { id: true } }),
        this.dataSource
          .getRepository(AgentMcpServerAccess)
          .count({ where: { agent_id: source.id, enabled: true } }),
      ]);
    const modelParams = await findCopyableModelParams(
      this.dataSource,
      source.id,
      headerTiers.map((t) => t.id),
    );

    return {
      providers,
      tierAssignments,
      specificityAssignments,
      headerTiers: headerTiers.length,
      modelParams: modelParams.length,
      mcpServers,
      tags: Object.keys(source.tags ?? {}).length,
    };
  }

  async suggestName(tenantId: string | null, sourceName: string): Promise<string> {
    const source = await this.findOwnedAgent(tenantId, sourceName);
    if (!source) throw new NotFoundException(`Key "${sourceName}" not found`);

    const existingNames = await this.agentRepo
      .createQueryBuilder('a')
      .where('a.tenant_id = :tenantId', { tenantId: source.tenant_id })
      .andWhere('a.deleted_at IS NULL')
      .select('a.name', 'name')
      .getRawMany<{ name: string }>();
    const taken = new Set(existingNames.map((r) => r.name));

    const base = `${sourceName}-copy`;
    if (!taken.has(base)) return base;
    for (let i = 2; i <= 999; i++) {
      const candidate = `${base}-${i}`;
      if (!taken.has(candidate)) return candidate;
    }
    return `${base}-${Date.now()}`;
  }

  async duplicate(
    tenantId: string | null,
    sourceName: string,
    params: { name: string; displayName: string },
  ): Promise<DuplicateAgentResult> {
    const source = await this.findOwnedAgent(tenantId, sourceName);
    if (!source) throw new NotFoundException(`Key "${sourceName}" not found`);

    const clash = await this.findOwnedAgent(tenantId, params.name);
    if (clash) throw new ConflictException(`Key "${params.name}" already exists`);

    // Copying an enabled key enables Autofix on a new one, like the create dialog.
    if (source.autofix_enabled === true) await this.autofixStats.recordAutofixConsent();

    const rawKey = this.generateOtlpKey();
    const secret = getEncryptionSecret();
    const newAgentId = uuidv4();
    const now = sqlNow();

    const tags = source.tags ?? {};
    const copied = await this.dataSource.transaction(async (manager) => {
      await this.insertAgentCopy(manager, source, params, { newAgentId, tags, rawKey, secret });
      const providers = await copyEnabledProviders(manager, source.id, newAgentId);
      const tierAssignments = await copyTierAssignments(manager, source.id, newAgentId, now);
      const specificityAssignments = await copySpecificity(manager, source.id, newAgentId, now);
      const headerTierIds = await copyHeaderTiers(manager, source.id, newAgentId, now);
      const modelParams = await copyModelParams(manager, source.id, newAgentId, now, headerTierIds);
      const mcpServers = await copyMcpServerAccess(manager, source.id, newAgentId);
      return {
        providers,
        tierAssignments,
        specificityAssignments,
        headerTiers: headerTierIds.size,
        modelParams,
        mcpServers,
        tags: Object.keys(tags).length,
      };
    });

    this.routingCache.invalidateAgent(newAgentId);

    return {
      agentId: newAgentId,
      agentName: params.name,
      displayName: params.displayName,
      apiKey: rawKey,
      copied,
    };
  }

  /** Insert the copy's agent row (carrying the source's tags) and its ingest key. */
  private async insertAgentCopy(
    manager: EntityManager,
    source: Agent,
    params: { name: string; displayName: string },
    copy: { newAgentId: string; tags: Tags; rawKey: string; secret: string },
  ): Promise<void> {
    const { newAgentId, tags, rawKey, secret } = copy;
    await manager.getRepository(Agent).insert({
      id: newAgentId,
      name: params.name,
      display_name: params.displayName,
      description: source.description,
      agent_category: source.agent_category,
      agent_platform: source.agent_platform,
      complexity_routing_enabled: source.complexity_routing_enabled,
      autofix_enabled: source.autofix_enabled,
      record_messages: source.record_messages,
      tags,
      is_active: true,
      tenant_id: source.tenant_id,
    });
    // The copy was given these pairs just now, like a key created with them.
    await this.tenantTags.upsert(source.tenant_id, tags, manager);

    await manager.getRepository(AgentApiKey).insert({
      id: uuidv4(),
      key: encrypt(rawKey, secret),
      key_hash: hashKey(rawKey),
      key_prefix: keyPrefix(rawKey),
      label: `${params.name} ingest key`,
      tenant_id: source.tenant_id,
      agent_id: newAgentId,
      is_active: true,
    });
  }
}
