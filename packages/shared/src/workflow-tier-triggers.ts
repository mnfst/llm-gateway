import type {
  WorkflowConditionNode,
  WorkflowConditionRule,
  WorkflowDefinition,
  WorkflowNode,
} from './workflow';
import { isTierStep, mainPath, workflowTierIds, type WorkflowTierRef } from './workflow-tiers';

/**
 * The header of a custom tier, read from and written to a workflow: what the
 * header-tier API and the tier list of the CLI state as the tier's trigger.
 */

/** The header that sends a request to a tier, as an If step states it. */
export interface WorkflowTierTrigger {
  header_key: string;
  header_value: string;
}

/** The rules whose branch leads straight to a model step that uses the tier. */
function rulesOf(
  definition: WorkflowDefinition,
  tierId: string,
): { node: WorkflowConditionNode; rule: WorkflowConditionRule }[] {
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));
  const found: { node: WorkflowConditionNode; rule: WorkflowConditionRule }[] = [];
  for (const node of definition.nodes) {
    if (node.type !== 'condition') continue;
    for (const rule of node.rules) {
      if (isTierStep(byId.get(node.outputs[rule.id] ?? ''), tierId)) found.push({ node, rule });
    }
  }
  return found;
}

function isHeaderMatch(rule: WorkflowConditionRule): boolean {
  return rule.source === 'header' && rule.operator === 'equals';
}

/**
 * Applies a tier's new header to its branch. Only a branch that still checks
 * one header for one value is changed: a rule someone rewrote on the canvas
 * (another source, "contains"…) is theirs.
 */
export function setTierTrigger(
  definition: WorkflowDefinition,
  tier: WorkflowTierRef,
): WorkflowDefinition {
  const mine = new Set(
    rulesOf(definition, tier.id)
      .filter(({ rule }) => isHeaderMatch(rule))
      .map(({ node, rule }) => `${node.id}:${rule.id}`),
  );
  const key = tier.header_key.toLowerCase();
  let changed = false;
  const nodes = definition.nodes.map((node): WorkflowNode => {
    if (node.type !== 'condition') return node;
    const rules = node.rules.map((rule) => {
      const same = rule.key === key && rule.value === tier.header_value;
      if (same || !mine.has(`${node.id}:${rule.id}`)) return rule;
      changed = true;
      return { ...rule, key, value: tier.header_value };
    });
    return { ...node, rules };
  });
  // Nothing to change: the same definition comes back, so a caller can tell.
  return changed ? { ...definition, nodes } : definition;
}

/** How many branches of the workflow lead to a step. */
function waysInto(definition: WorkflowDefinition, id: string): number {
  let count = 0;
  for (const node of definition.nodes) {
    for (const target of Object.values(node.outputs)) if (target === id) count++;
  }
  return count;
}

/**
 * The header that sends a request to each tier, when one header is the whole
 * story: one model step uses the tier, the only way into it is a branch that
 * checks one header for one value, and the If step of that branch is on the
 * main path, so no other branch has to be taken first. A tier reached any
 * other way has no single header to state.
 */
export function workflowTierTriggers(
  definition: WorkflowDefinition,
): Map<string, WorkflowTierTrigger> {
  const triggers = new Map<string, WorkflowTierTrigger>();
  const main = new Set(mainPath(definition).map((node) => node.id));
  for (const tierId of workflowTierIds(definition)) {
    const steps = definition.nodes.filter((node) => isTierStep(node, tierId));
    const rules = rulesOf(definition, tierId);
    if (steps.length !== 1 || rules.length !== 1) continue;
    const { node, rule } = rules[0];
    if (!main.has(node.id) || waysInto(definition, steps[0].id) !== 1) continue;
    if (!isHeaderMatch(rule) || rule.key === '' || rule.value === '') continue;
    triggers.set(tierId, { header_key: rule.key, header_value: rule.value });
  }
  return triggers;
}
