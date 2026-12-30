import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import {
  addTierBranch,
  parseWorkflowDefinition,
  removeTierBranch,
  setTierTrigger,
  workflowIssues,
  workflowTierIds,
  type WorkflowDefinition,
  type WorkflowTierRef,
} from 'manifest-shared';
import { AgentWorkflow } from '../../entities/agent-workflow.entity';
import { utcNow } from '../../common/utils/postgres-sql';
import { lockWorkflow } from './workflow-tier-sync';

/**
 * What a change to a custom tier means for the saved workflow of its key:
 *  - `add`: the tier routes requests, so it gets a branch (a new tier, or one switched on);
 *  - `trigger`: its header changed, so the branch that checks it follows;
 *  - `remove`: it no longer routes requests (switched off, or deleted), so its branch goes.
 */
export type TierWorkflowChange =
  | { kind: 'add'; tier: WorkflowTierRef }
  | { kind: 'trigger'; tier: WorkflowTierRef }
  | { kind: 'remove'; tierId: string };

export const TIER_NOT_PLACED =
  'This route could not be added to the workflow of the key. ' +
  'Create it switched off, then place it on the Routing tab.';

function changed(definition: WorkflowDefinition, change: TierWorkflowChange): WorkflowDefinition {
  if (change.kind === 'add') return addTierBranch(definition, change.tier);
  if (change.kind === 'trigger') return setTierTrigger(definition, change.tier);
  return removeTierBranch(definition, change.tierId);
}

/**
 * The workflow once the change is applied, as it would be read back, and
 * whether it differs from the stored one. Null when the stored one cannot be
 * read, or when the result could not run. A saved workflow always runs: one
 * that cannot be read or has something to fix stops every request of the key,
 * so such a result is never written.
 */
function nextDefinition(
  stored: unknown,
  change: TierWorkflowChange,
): { definition: WorkflowDefinition; differs: boolean } | null {
  const before = parseWorkflowDefinition(stored);
  if (!before.ok) return null;
  const after = parseWorkflowDefinition(changed(before.definition, change));
  if (!after.ok) return null;
  if (workflowIssues(after.definition).length > workflowIssues(before.definition).length) {
    return null;
  }
  // Both sides went through the parser, so the same steps give the same text.
  const differs = JSON.stringify(after.definition) !== JSON.stringify(before.definition);
  return { definition: after.definition, differs };
}

/** Keeps the saved workflow of a key in step with a custom tier changed outside the canvas. */
@Injectable()
export class WorkflowTierService {
  constructor(
    @InjectRepository(AgentWorkflow)
    private readonly repo: Repository<AgentWorkflow>,
  ) {}

  /**
   * Runs `write` (the change to the tier row) and the change it means for the
   * key's saved workflow in one transaction, so neither is applied without
   * the other. A key without a saved workflow only gets `write`.
   *
   * An `add` that cannot be placed is refused with 409 before `write` runs.
   */
  apply<T>(
    agentId: string,
    change: TierWorkflowChange,
    write: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.repo.manager.transaction(async (manager) => {
      await lockWorkflow(manager, agentId);
      const row = await manager.getRepository(AgentWorkflow).findOne({
        where: { agent_id: agentId },
      });
      if (row) await this.rewrite(manager, row, change);
      return write(manager);
    });
  }

  private async rewrite(
    manager: EntityManager,
    row: AgentWorkflow,
    change: TierWorkflowChange,
  ): Promise<void> {
    const next = nextDefinition(row.definition, change);
    if (change.kind === 'add') {
      const placed = next !== null && workflowTierIds(next.definition).includes(change.tier.id);
      if (!placed) throw new ConflictException(TIER_NOT_PLACED);
    }
    if (!next?.differs) return;
    // Dated in UTC wall-clock like every write of this table, and moved on so
    // an open canvas is told its copy is stale when it saves.
    await manager
      .getRepository(AgentWorkflow)
      .update({ agent_id: row.agent_id }, { definition: next.definition, updated_at: utcNow });
  }
}
