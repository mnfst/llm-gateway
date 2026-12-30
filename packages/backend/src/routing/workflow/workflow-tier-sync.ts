import { BadRequestException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import {
  workflowTierIds,
  workflowTierTriggers,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowTierRef,
} from 'manifest-shared';
import { HeaderTier } from '../../entities/header-tier.entity';
import { RESERVED_HEADER_KEYS } from '../header-tiers/reserved-header-keys';

/**
 * Custom tiers and the saved workflow of a key, on the database side.
 *
 * Once a key has a saved workflow, its If steps decide which custom tier a
 * request uses. The tier rows follow: a tier is enabled when a model step uses
 * it, and its header is the one its branch checks. A reader that only knows
 * the tiers (the tier list of the API, the model deprecation notes, the
 * worked-out workflow after a reset) then still tells the truth.
 */

/** What the workflow needs to know of a custom tier. */
export function tierRef(tier: HeaderTier): WorkflowTierRef {
  return {
    id: tier.id,
    name: tier.name,
    header_key: tier.header_key,
    header_value: tier.header_value,
  };
}

/**
 * One writer at a time per key, for the writes that touch both its workflow
 * and its custom tiers. Held until the transaction ends.
 */
export async function lockWorkflow(manager: EntityManager, agentId: string): Promise<void> {
  await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`workflow:${agentId}`]);
}

/** The custom tiers of a key, in the order they are checked. */
export function findTiers(manager: EntityManager, agentId: string): Promise<HeaderTier[]> {
  return manager
    .getRepository(HeaderTier)
    .find({ where: { agent_id: agentId }, order: { sort_order: 'ASC' } });
}

const ROUTE_GONE = 'this route no longer exists. Choose another one.';

/** The model steps that name a custom tier the key does not have, as issues. */
export function tierIssues(
  definition: WorkflowDefinition,
  tiers: readonly Pick<HeaderTier, 'id'>[],
): WorkflowIssue[] {
  const known = new Set(tiers.map((tier) => tier.id));
  return definition.nodes.flatMap((node): WorkflowIssue[] => {
    if (node.type !== 'inference' || node.source !== 'tier' || !node.tier) return [];
    if (known.has(node.tier)) return [];
    const message = `${node.label || 'Model'}: ${ROUTE_GONE}`;
    return [{ nodeId: node.id, port: null, code: 'missing_model', message }];
  });
}

/** Refuses a workflow whose model step names a tier that is not one of the key's. */
export function assertKnownTiers(
  definition: WorkflowDefinition,
  tiers: readonly Pick<HeaderTier, 'id'>[],
): void {
  const [issue] = tierIssues(definition, tiers);
  if (issue) throw new BadRequestException(issue.message);
}

const pairOf = (key: string, value: string): string => JSON.stringify([key, value]);

/**
 * The header each tier gets from the workflow. A tier keeps its own when the
 * workflow states none for it, when the header carries a credential, or when
 * another tier already has that header and value.
 */
function plannedTriggers(
  tiers: readonly HeaderTier[],
  definition: WorkflowDefinition,
): Map<string, { header_key: string; header_value: string }> {
  const pairs = new Map(tiers.map((tier) => [tier.id, pairOf(tier.header_key, tier.header_value)]));
  const planned = new Map<string, { header_key: string; header_value: string }>();
  for (const [id, trigger] of workflowTierTriggers(definition)) {
    const wanted = pairOf(trigger.header_key, trigger.header_value);
    if (!pairs.has(id) || pairs.get(id) === wanted) continue;
    if (RESERVED_HEADER_KEYS.has(trigger.header_key)) continue;
    const taken = [...pairs].some(([other, pair]) => other !== id && pair === wanted);
    if (taken) continue;
    pairs.set(id, wanted);
    planned.set(id, trigger);
  }
  return planned;
}

/**
 * Puts the tiers of a key in step with the workflow that was just saved, in
 * the same transaction. Only the rows that change are written.
 */
export async function syncTiers(
  manager: EntityManager,
  tiers: readonly HeaderTier[],
  definition: WorkflowDefinition,
): Promise<void> {
  const used = new Set(workflowTierIds(definition));
  const triggers = plannedTriggers(tiers, definition);
  const now = new Date().toISOString();
  for (const tier of tiers) {
    const enabled = used.has(tier.id);
    const trigger = triggers.get(tier.id);
    if (tier.enabled === enabled && !trigger) continue;
    await manager
      .getRepository(HeaderTier)
      .update({ id: tier.id }, { enabled, ...trigger, updated_at: now });
  }
}
