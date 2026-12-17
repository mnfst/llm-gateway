import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { trimTagValues, type Tags } from 'manifest-shared';
import { Agent } from '../entities/agent.entity';
import { TenantTagsService } from './tenant-tags.service';
import { applyTagChanges, droppedPairs, keyTagsError, sameTags } from './key-tags';

export interface BulkTagsInput {
  agents: string[];
  set?: Tags;
  unset?: string[];
}

/** Tags several keys at once (POST /api/v1/agent-tags/bulk). */
@Injectable()
export class AgentTagsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantTags: TenantTagsService,
  ) {}

  /**
   * Applies `set`, then `unset`, to every listed key of the tenant, in one
   * transaction. One unknown key, or one key over the tag ceiling, refuses
   * the whole batch. `updated` counts the listed
   * keys; `changed` counts the keys whose tags differ afterwards, so the
   * dashboard can say "removed from 0 keys" when no key carried the name.
   * Once committed, the pairs the keys dropped are forgotten if nothing else
   * uses them.
   */
  async bulkUpdate(
    tenantId: string | null,
    input: BulkTagsInput,
  ): Promise<{ updated: number; changed: number }> {
    const set = input.set ? trimTagValues(input.set) : undefined;
    const unset = input.unset ?? [];
    if (!set && unset.length === 0) {
      throw new BadRequestException('Send "set", "unset" or both.');
    }
    const names = [...new Set(input.agents)];
    if (!tenantId) throw new NotFoundException(`Key "${names[0]}" not found`);

    const result = await this.dataSource.transaction(async (manager) => {
      const agents = await manager
        .getRepository(Agent)
        .createQueryBuilder('a')
        .setLock('pessimistic_write')
        .where('a.tenant_id = :tenantId', { tenantId })
        .andWhere('a.name IN (:...names)', { names })
        .andWhere('a.deleted_at IS NULL')
        .andWhere('a.is_playground = false')
        // Lock the keys in one order, so two batches over the same keys queue
        // instead of deadlocking.
        .orderBy('a.id')
        .getMany();
      const found = new Set(agents.map((agent) => agent.name));
      const missing = names.filter((name) => !found.has(name));
      if (missing.length > 0) {
        throw new NotFoundException(
          `${missing.length === 1 ? 'Key' : 'Keys'} ${missing.map((n) => `"${n}"`).join(', ')} not found`,
        );
      }

      const updates = agents.map((agent) => {
        const before = agent.tags ?? {};
        const tags = applyTagChanges(before, set, unset);
        const error = keyTagsError(agent.name, tags);
        if (error) throw new BadRequestException(error);
        return {
          id: agent.id,
          tags,
          changed: !sameTags(before, tags),
          dropped: droppedPairs(before, tags),
        };
      });

      // A key whose tags come out the same keeps its row, and its updated_at, as it was.
      for (const { id, tags } of updates.filter((update) => update.changed)) {
        await manager
          .createQueryBuilder()
          .update(Agent)
          .set({ tags, updated_at: () => 'NOW()' })
          .where('id = :id', { id })
          .execute();
      }
      if (set) {
        // A name both set and unset ends up on no key: only the pairs that stay are remembered.
        const kept = Object.fromEntries(
          Object.entries(set).filter(([name]) => !unset.includes(name)),
        );
        await this.tenantTags.upsert(tenantId, kept, manager);
      }
      return {
        updated: updates.length,
        changed: updates.filter((u) => u.changed).length,
        dropped: updates.flatMap((u) => u.dropped),
      };
    });
    await this.tenantTags.forgetUnusedAfterWrite(tenantId, result.dropped);
    return { updated: result.updated, changed: result.changed };
  }
}
