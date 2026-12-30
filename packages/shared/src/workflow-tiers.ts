import {
  WORKFLOW_CONDITION_ELSE,
  WORKFLOW_CONDITION_MAX_RULES,
  WORKFLOW_MAX_NODES,
  workflowPassthroughPort,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
  type WorkflowInferenceNode,
  type WorkflowNode,
} from './workflow';
import { WORKFLOW_NODE_LABELS, createDefaultWorkflow } from './workflow-templates';

/**
 * Custom tiers and the workflow.
 *
 * A custom tier is a route of a key (a model, its fallbacks, its parameters)
 * with the header that sends a request to it. On the canvas it is one branch
 * of an If step that leads to a model step using the tier.
 *
 * A key that never saved a workflow has the one `createTierWorkflow` works out
 * from its tiers, and is served by its routing as it always was. Once a
 * workflow is saved, its If steps decide: the functions below keep it in step
 * with a tier that is created, changed or removed outside the canvas.
 */

/** What the workflow needs to know of a custom tier. */
export interface WorkflowTierRef {
  id: string;
  name: string;
  header_key: string;
  header_value: string;
}

export function isTierStep(
  node: WorkflowNode | undefined,
  tierId: string,
): node is WorkflowInferenceNode {
  return node?.type === 'inference' && node.source === 'tier' && node.tier === tierId;
}

/** The ids of the custom tiers the model steps of a workflow use, each one once. */
export function workflowTierIds(definition: WorkflowDefinition): string[] {
  const ids = new Set<string>();
  for (const node of definition.nodes) {
    if (node.type === 'inference' && node.source === 'tier' && node.tier) ids.add(node.tier);
  }
  return [...ids];
}

function freeId(taken: ReadonlySet<string>, prefix: string): string {
  let n = 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** The steps in the order a request can meet them, from the request step. */
function inOrder(definition: WorkflowDefinition): WorkflowNode[] {
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const queue = [definition.start];
  const ordered: WorkflowNode[] = [];
  while (queue.length > 0) {
    const node = byId.get(queue.shift() as string);
    if (!node || seen.has(node.id)) continue;
    seen.add(node.id);
    ordered.push(node);
    for (const target of Object.values(node.outputs)) if (target) queue.push(target);
  }
  return ordered;
}

/**
 * The steps a request meets when nothing stands out: from the request step,
 * through "otherwise", "no" and "next", up to the first model step or dead end.
 */
export function mainPath(definition: WorkflowDefinition): WorkflowNode[] {
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));
  const path: WorkflowNode[] = [];
  let node = byId.get(definition.start);
  while (node && !path.includes(node)) {
    path.push(node);
    if (node.type === 'inference') break;
    const port = workflowPassthroughPort(node);
    node = port ? byId.get(node.outputs[port] ?? '') : undefined;
  }
  return path;
}

function usesDefaultRoute(node: WorkflowNode | undefined): node is WorkflowInferenceNode {
  return node?.type === 'inference' && node.source === 'routing';
}

/**
 * The model step a new branch is placed in front of: the one on the default
 * route that ends the main path, else the first one a request can meet.
 */
function defaultRouteStep(definition: WorkflowDefinition): WorkflowInferenceNode | undefined {
  const last = mainPath(definition).at(-1);
  return usesDefaultRoute(last) ? last : inOrder(definition).find(usesDefaultRoute);
}

function tierRule(id: string, tier: WorkflowTierRef): WorkflowConditionRule {
  return {
    id,
    label: tier.name,
    source: 'header',
    key: tier.header_key.toLowerCase(),
    operator: 'equals',
    value: tier.header_value,
  };
}

/** Every edge that pointed to `from` now points to `to`. */
function repoint(nodes: WorkflowNode[], from: string, to: string | null): WorkflowNode[] {
  return nodes.map((node) => {
    if (!Object.values(node.outputs).includes(from)) return node;
    const outputs = Object.fromEntries(
      Object.entries(node.outputs).map(([port, target]) => [port, target === from ? to : target]),
    );
    return { ...node, outputs } as WorkflowNode;
  });
}

/**
 * Gives a tier its branch: a rule on the If step that stands right before the
 * model step of the default route (a new If step when there is none), and a
 * model step that uses the tier and is followed by the same steps. Every step
 * that ran before the default route still runs before the new branch.
 *
 * The definition comes back unchanged when a step already uses the tier, when
 * no model step uses the default route, or when the workflow is full.
 */
export function addTierBranch(
  definition: WorkflowDefinition,
  tier: WorkflowTierRef,
): WorkflowDefinition {
  if (workflowTierIds(definition).includes(tier.id)) return definition;
  const main = defaultRouteStep(definition);
  if (!main) return definition;
  const taken = new Set(definition.nodes.map((node) => node.id));
  const step: WorkflowInferenceNode = {
    id: freeId(taken, 'tier-'),
    type: 'inference',
    label: tier.name,
    source: 'tier',
    tier: tier.id,
    metadata: {},
    outputs: { next: main.outputs.next ?? null },
  };
  const before = definition.nodes.find(
    (node): node is WorkflowConditionNode =>
      node.type === 'condition' &&
      node.outputs[WORKFLOW_CONDITION_ELSE] === main.id &&
      node.rules.length < WORKFLOW_CONDITION_MAX_RULES,
  );
  if (before) {
    if (definition.nodes.length + 1 > WORKFLOW_MAX_NODES) return definition;
    const rule = tierRule(freeId(new Set(Object.keys(before.outputs)), 'b'), tier);
    const grown: WorkflowConditionNode = {
      ...before,
      rules: [...before.rules, rule],
      // The new branch goes before "otherwise", which stays the last one.
      outputs: {
        ...Object.fromEntries(before.rules.map((r) => [r.id, before.outputs[r.id] ?? null])),
        [rule.id]: step.id,
        [WORKFLOW_CONDITION_ELSE]: main.id,
      },
    };
    const nodes = definition.nodes.map((node) => (node.id === before.id ? grown : node));
    return { ...definition, nodes: [...nodes, step] };
  }
  if (definition.nodes.length + 2 > WORKFLOW_MAX_NODES) return definition;
  const rule = tierRule('b1', tier);
  const added: WorkflowConditionNode = {
    id: freeId(taken, 'route-'),
    type: 'condition',
    label: WORKFLOW_NODE_LABELS.condition,
    rules: [rule],
    outputs: { [rule.id]: step.id, [WORKFLOW_CONDITION_ELSE]: main.id },
  };
  const nodes = repoint(definition.nodes, main.id, added.id);
  return { ...definition, nodes: [...nodes, added, step] };
}

/**
 * The workflow of a key that never saved one: the request goes to its default
 * route, behind one If step with a branch per custom tier, in the order the
 * tiers are checked.
 */
export function createTierWorkflow(tiers: readonly WorkflowTierRef[]): WorkflowDefinition {
  return tiers.reduce(addTierBranch, createDefaultWorkflow());
}

/** Steps nothing leads to any more are dropped: they cannot run. */
function reachable(definition: WorkflowDefinition): WorkflowDefinition {
  const kept = new Set(inOrder(definition).map((node) => node.id));
  return { ...definition, nodes: definition.nodes.filter((node) => kept.has(node.id)) };
}

function withoutRules(node: WorkflowConditionNode, gone: ReadonlySet<string>): WorkflowNode {
  const rules = node.rules.filter((rule) => !gone.has(rule.id));
  const outputs = Object.fromEntries(
    Object.entries(node.outputs).filter(([port]) => !gone.has(port)),
  );
  return { ...node, rules, outputs };
}

/**
 * Takes a tier out of a workflow: the branches that lead straight to a model
 * step using it go, an If step left without a branch goes too, and a model
 * step still reached another way uses the default route instead.
 */
export function removeTierBranch(
  definition: WorkflowDefinition,
  tierId: string,
): WorkflowDefinition {
  const steps = new Set(
    definition.nodes.filter((node) => isTierStep(node, tierId)).map((node) => node.id),
  );
  if (steps.size === 0) return definition;
  let nodes = definition.nodes.map((node): WorkflowNode => {
    if (isTierStep(node, tierId)) return { ...node, source: 'routing', tier: null };
    if (node.type !== 'condition') return node;
    const gone = new Set(
      node.rules.filter((rule) => steps.has(node.outputs[rule.id] ?? '')).map((rule) => rule.id),
    );
    return gone.size === 0 ? node : withoutRules(node, gone);
  });
  const empty = nodes.filter((node) => node.type === 'condition' && node.rules.length === 0);
  for (const { id } of empty) {
    // Read again: taking out the If step behind this one has changed where it leads.
    const node = nodes.find((candidate) => candidate.id === id) as WorkflowNode;
    nodes = repoint(nodes, id, node.outputs[WORKFLOW_CONDITION_ELSE] ?? null);
  }
  return reachable({ ...definition, nodes });
}
