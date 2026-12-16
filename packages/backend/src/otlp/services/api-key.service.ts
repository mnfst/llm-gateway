import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  applyToolLabel,
  categoryForPlatform,
  platformFromToolLabel,
  trimLabelValues,
  type Labels,
} from 'manifest-shared';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { Tenant } from '../../entities/tenant.entity';
import { Agent } from '../../entities/agent.entity';
import { AgentApiKey } from '../../entities/agent-api-key.entity';
import { hashKey, keyPrefix } from '../../common/utils/hash.util';
import {
  encrypt,
  decryptWithAny,
  getEncryptionSecret,
  getDecryptionSecrets,
} from '../../common/utils/crypto.util';
import { API_KEY_PREFIX } from '../../common/constants/api-key.constants';
import { AgentKeyAuthGuard } from '../guards/agent-key-auth.guard';
import { TenantLabelsService } from '../../labels/tenant-labels.service';
import { keyLabelsError } from '../../labels/key-labels';

@Injectable()
export class ApiKeyGeneratorService {
  constructor(
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
    @InjectRepository(AgentApiKey)
    private readonly keyRepo: Repository<AgentApiKey>,
    private readonly otlpAuthGuard: AgentKeyAuthGuard,
    private readonly tenantLabels: TenantLabelsService,
    private readonly dataSource: DataSource,
  ) {}

  private generateKey(): string {
    return API_KEY_PREFIX + randomBytes(32).toString('base64url');
  }

  async onboardAgent(
    params: {
      /** Known tenant (e.g. from an API-key context). Skips owner resolution. */
      tenantId?: string | null;
      /** Owner to resolve (and lazily create) the tenant for, when no tenantId is known. */
      ownerUserId?: string | null;
      agentName: string;
      organizationName?: string;
      email?: string;
      agentDescription?: string;
      displayName?: string;
      agentCategory?: string;
      agentPlatform?: string;
      /** Explicit Autofix choice. Undefined → column default / mode inherit (NULL). */
      autofixEnabled?: boolean;
      /** Explicit recording choice. Undefined → column default (true for new agents). */
      recordMessages?: boolean;
      /** Labels the key carries from its first request. Validated by the caller. */
      labels?: Labels;
    },
    /** Run inside the caller's transaction instead of opening one. */
    outerManager?: EntityManager,
  ): Promise<{
    tenantId: string;
    agentId: string;
    apiKey: string;
    labels: Labels;
    /** The key's tool: the one sent, or the one its tool label names (S9-D6). */
    agentPlatform: string | null;
    agentCategory: string | null;
    /** Set when the tool label was skipped because the key is full (LEAD-D22). */
    notice: string | null;
  }> {
    if (!params.tenantId && !params.ownerUserId) {
      throw new NotFoundException('No tenant available for agent onboarding');
    }
    // Picking a tool adds the label tool: <platform> (C11), unless the caller
    // typed a tool label of its own or the key already holds 10 labels: then
    // the key keeps its tool without the label (LEAD-D22).
    const { labels, notice } = applyToolLabel(
      trimLabelValues(params.labels ?? {}),
      params.agentPlatform,
    );
    // The other direction (S9-D6): a key created with tool: <known platform>
    // and no tool of its own gets that tool. A request that sends its tool
    // wrote the label above and derives nothing, so the two never fight.
    const derived = params.agentPlatform ? null : platformFromToolLabel(labels);
    const agentPlatform = params.agentPlatform ?? derived;
    const agentCategory = params.agentCategory ?? (derived ? categoryForPlatform(derived) : null);
    const countError = keyLabelsError(params.agentName, labels, {});
    if (countError) throw new BadRequestException(countError);
    const rawKey = this.generateKey();

    // One transaction: a failure on the tenant labels or the key insert leaves
    // no agent without a key and no tenant created for nothing.
    const run = async (manager: EntityManager) => {
      const tenantRepo = manager.getRepository(Tenant);
      let tenantId: string;
      if (params.tenantId) {
        tenantId = params.tenantId;
      } else {
        const ownerUserId = params.ownerUserId as string;
        const existing = await tenantRepo.findOne({ where: { owner_user_id: ownerUserId } });
        if (existing) {
          tenantId = existing.id;
        } else {
          tenantId = uuidv4();
          await tenantRepo.insert({
            id: tenantId,
            // `name` keeps mirroring the owner id until it's repurposed as a
            // display slug; resolution only ever reads owner_user_id.
            name: ownerUserId,
            owner_user_id: ownerUserId,
            organization_name: params.organizationName ?? null,
            email: params.email ?? null,
            is_active: true,
          });
        }
      }

      const agentId = uuidv4();
      await manager.getRepository(Agent).insert({
        id: agentId,
        name: params.agentName,
        display_name: params.displayName ?? null,
        description: params.agentDescription ?? null,
        agent_category: agentCategory,
        agent_platform: agentPlatform,
        // Only set when the caller made an explicit choice. Leaving them out lets
        // the column default / NULL-inherit path apply (Autofix mode default,
        // recording ON for new agents).
        ...(params.autofixEnabled !== undefined ? { autofix_enabled: params.autofixEnabled } : {}),
        ...(params.recordMessages !== undefined ? { record_messages: params.recordMessages } : {}),
        labels,
        is_active: true,
        tenant_id: tenantId,
      });
      await this.tenantLabels.upsert(tenantId, labels, manager);

      await manager.getRepository(AgentApiKey).insert({
        id: uuidv4(),
        key: encrypt(rawKey, getEncryptionSecret()),
        key_hash: hashKey(rawKey),
        key_prefix: keyPrefix(rawKey),
        label: `${params.agentName} ingest key`,
        tenant_id: tenantId,
        agent_id: agentId,
        is_active: true,
      });

      return { tenantId, agentId, apiKey: rawKey, labels, agentPlatform, agentCategory, notice };
    };
    return outerManager ? run(outerManager) : this.dataSource.transaction(run);
  }

  async getKeyForAgent(
    tenantId: string,
    agentName: string,
  ): Promise<{ keyPrefix: string; fullKey?: string }> {
    const keyRecord = await this.keyRepo
      .createQueryBuilder('k')
      .leftJoin('k.agent', 'a')
      .where('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.name = :agentName', { agentName })
      .andWhere('a.deleted_at IS NULL')
      .andWhere('k.is_active = true')
      .getOne();

    if (!keyRecord) {
      throw new NotFoundException('No active API key found for this agent');
    }

    if (keyRecord.key) {
      try {
        const fullKey = decryptWithAny(keyRecord.key, getDecryptionSecrets()).plaintext;
        return { keyPrefix: keyRecord.key_prefix, fullKey };
      } catch {
        return { keyPrefix: keyRecord.key_prefix };
      }
    }

    return { keyPrefix: keyRecord.key_prefix };
  }

  async rotateKey(tenantId: string, agentName: string): Promise<{ apiKey: string }> {
    const agent = await this.agentRepo
      .createQueryBuilder('a')
      .where('a.name = :agentName', { agentName })
      .andWhere('a.tenant_id = :tenantId', { tenantId })
      .andWhere('a.deleted_at IS NULL')
      .getOne();
    if (!agent) throw new NotFoundException('Agent not found or access denied');

    await this.keyRepo.delete({ agent_id: agent.id });
    this.otlpAuthGuard.clearCache();

    const rawKey = this.generateKey();
    const keyId = uuidv4();
    await this.keyRepo.insert({
      id: keyId,
      key: encrypt(rawKey, getEncryptionSecret()),
      key_hash: hashKey(rawKey),
      key_prefix: keyPrefix(rawKey),
      label: `${agent.name} ingest key (rotated)`,
      tenant_id: agent.tenant_id,
      agent_id: agent.id,
      is_active: true,
    });

    return { apiKey: rawKey };
  }
}
