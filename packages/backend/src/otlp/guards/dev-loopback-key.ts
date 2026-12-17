import { IsNull, type Repository } from 'typeorm';
import type { Tags } from 'manifest-shared';
import { AgentApiKey } from '../../entities/agent-api-key.entity';
import type { IngestionContext } from '../interfaces/ingestion-context.interface';

/** What the guard reads by key id on every request: the key's current name and tags. */
export interface CurrentKeyRow {
  agent_name: string;
  tags: Tags | null;
}

type DevKey = Pick<IngestionContext, 'tenantId' | 'agentId' | 'userId'> & {
  keyId: string;
  expiresAt: number;
};

/**
 * The key a development loopback request without an mnfst_ token acts as.
 * The key is cached for `ttlMs`, but its name and tags are read on every
 * request, like the cache hit of a real key, so a rename or a tag change
 * applies from the next request. A key that is gone is resolved again.
 */
export class DevLoopbackContext {
  private cached: DevKey | null = null;

  constructor(
    private readonly keyRepo: Repository<AgentApiKey>,
    private readonly ttlMs: number,
    private readonly readCurrentKey: (keyId: string) => Promise<CurrentKeyRow | undefined>,
  ) {}

  async resolve(): Promise<IngestionContext | null> {
    const cached = this.cached;
    if (cached && cached.expiresAt > Date.now()) {
      const current = await this.readCurrentKey(cached.keyId);
      if (current) {
        const { tenantId, agentId, userId } = cached;
        const tags = current.tags ?? {};
        return { tenantId, agentId, userId, agentName: current.agent_name, tags };
      }
      this.cached = null;
    }
    const keyRecord = await this.findKey();
    if (!keyRecord) return null;
    const ctx: IngestionContext = {
      tenantId: keyRecord.tenant_id,
      agentId: keyRecord.agent_id,
      agentName: keyRecord.agent.name,
      userId: keyRecord.tenant.owner_user_id,
      tags: keyRecord.agent.tags ?? {},
    };
    const { tenantId, agentId, userId } = ctx;
    const expiresAt = Date.now() + this.ttlMs;
    this.cached = { keyId: keyRecord.id, tenantId, agentId, userId, expiresAt };
    return ctx;
  }

  /**
   * The seed tenant's active key when there is one, so a shared dev database
   * doesn't route loopback traffic into another developer's data simply
   * because their key was inserted first; else any active key. A key of a
   * deleted agent is never picked.
   */
  private async findKey(): Promise<AgentApiKey | null> {
    const seedKey = await this.keyRepo
      .createQueryBuilder('k')
      .leftJoinAndSelect('k.agent', 'a')
      .leftJoinAndSelect('k.tenant', 't')
      .where('k.is_active = true')
      .andWhere('a.deleted_at IS NULL')
      .andWhere('k.tenant_id = :tid', { tid: 'seed-tenant-001' })
      .getOne();
    return (
      seedKey ??
      (await this.keyRepo.findOne({
        where: { is_active: true, agent: { deleted_at: IsNull() } },
        relations: ['agent', 'tenant'],
      }))
    );
  }
}
