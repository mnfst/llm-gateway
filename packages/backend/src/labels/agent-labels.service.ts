import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  TOOL_LABEL_NAME,
  categoryForPlatform,
  platformFromToolLabel,
  trimLabelValues,
  type Labels,
} from 'manifest-shared';
import { Agent } from '../entities/agent.entity';
import { TenantLabelsService } from './tenant-labels.service';
import { applyLabelChanges, keyLabelsError } from './key-labels';

export interface BulkLabelsInput {
  agents: string[];
  set?: Labels;
  unset?: string[];
}

/** True when both maps hold the same names with the same values, in any order. */
function sameLabels(a: Labels, b: Labels): boolean {
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.prototype.hasOwnProperty.call(b, name) && a[name] === b[name])
  );
}

/** Labels several keys at once (POST /api/v1/agent-labels/bulk). */
@Injectable()
export class AgentLabelsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly tenantLabels: TenantLabelsService,
  ) {}

  /**
   * Applies `set`, then `unset`, to every listed key of the tenant, in one
   * transaction. One unknown key, or one key over 10 labels or breaking its
   * restriction (C5), refuses the whole batch. `updated` counts the listed
   * keys; `changed` counts the keys whose labels differ afterwards, so the
   * dashboard can say "removed from 0 keys" when no key carried the name.
   */
  async bulkUpdate(
    tenantId: string | null,
    input: BulkLabelsInput,
  ): Promise<{ updated: number; changed: number }> {
    const set = input.set ? trimLabelValues(input.set) : undefined;
    const unset = input.unset ?? [];
    if (!set && unset.length === 0) {
      throw new BadRequestException('Send "set", "unset" or both.');
    }
    const names = [...new Set(input.agents)];
    if (!tenantId) throw new NotFoundException(`Key "${names[0]}" not found`);

    return this.dataSource.transaction(async (manager) => {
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

      const setsTool = !!set && Object.hasOwn(set, TOOL_LABEL_NAME);
      const updates = agents.map((agent) => {
        const before = agent.labels ?? {};
        const labels = applyLabelChanges(before, set, unset);
        const error = keyLabelsError(agent.name, labels, agent.allowed_labels ?? {});
        if (error) throw new BadRequestException(error);
        // A batch that sets tool: <known platform> moves each key's tool to
        // it, as a label write on one key does (S9-D6).
        const platform = setsTool ? platformFromToolLabel(labels) : null;
        const tool =
          platform && platform !== agent.agent_platform
            ? { agent_platform: platform, agent_category: categoryForPlatform(platform) }
            : {};
        return { id: agent.id, labels, tool, changed: !sameLabels(before, labels) };
      });

      for (const { id, labels, tool } of updates) {
        await manager
          .createQueryBuilder()
          .update(Agent)
          .set({ labels, ...tool, updated_at: () => 'NOW()' })
          .where('id = :id', { id })
          .execute();
      }
      if (set) await this.tenantLabels.upsert(tenantId, set, manager);
      return { updated: updates.length, changed: updates.filter((u) => u.changed).length };
    });
  }
}
