import type { EntityManager } from 'typeorm';
import type { Tags } from 'manifest-shared';
import { Agent } from '../../entities/agent.entity';
import type { TagChanges } from '../../tags/key-tags';

/** What PATCH /agents/:agentName may change, all applied in one transaction. */
export interface KeyChanges extends TagChanges {
  rename?: { name: string; displayName: string };
  agent_category?: string;
  agent_platform?: string;
}

/** A live, non-Playground key of the tenant, locked FOR UPDATE until the transaction ends. */
export function lockLiveKey(
  manager: EntityManager,
  tenantId: string,
  agentName: string,
): Promise<Agent | null> {
  return manager
    .getRepository(Agent)
    .createQueryBuilder('a')
    .setLock('pessimistic_write')
    .where('a.tenant_id = :tenantId', { tenantId })
    .andWhere('a.name = :agentName', { agentName })
    .andWhere('a.deleted_at IS NULL')
    .andWhere('a.is_playground = false')
    .getOne();
}

/** The agents columns an update writes besides the name: category, platform and tags. */
export function keyColumnUpdate(changes: KeyChanges, tags: Tags | null): Record<string, unknown> {
  const update: Record<string, unknown> = {};
  if (changes.agent_category !== undefined) update['agent_category'] = changes.agent_category;
  if (changes.agent_platform !== undefined) update['agent_platform'] = changes.agent_platform;
  if (tags !== null) update['tags'] = tags;
  return update;
}
