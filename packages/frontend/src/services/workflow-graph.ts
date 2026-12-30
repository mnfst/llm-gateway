import {
  createBlockNode,
  createConditionNode,
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  WORKFLOW_MAX_NODES,
  workflowPassthroughPort,
  workflowPorts,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';

/** Step types a user can add. The request step is fixed. */
export type AddableNodeType =
  'condition' | 'guard' | 'decision' | 'block' | 'inference' | 'restore';

export interface PortRef {
  nodeId: string;
  port: string;
}

function clone(definition: WorkflowDefinition): WorkflowDefinition {
  return JSON.parse(JSON.stringify(definition)) as WorkflowDefinition;
}

function nodeById(definition: WorkflowDefinition, id: string): WorkflowNode | undefined {
  return definition.nodes.find((node) => node.id === id);
}

export function newNodeId(definition: WorkflowDefinition): string {
  const taken = new Set(definition.nodes.map((node) => node.id));
  let id = '';
  do {
    id = `n${Math.random().toString(36).slice(2, 9)}`;
  } while (taken.has(id));
  return id;
}

/** The name of a Guardrail step until its guardrail is picked: the step then takes its name. */
export const NEW_GUARD_LABEL = 'New guardrail';
export const ANSWER_GUARD_LABEL = 'Check the answer';
export const NEW_BLOCK_LABEL = 'Refuse';

/** Names a Guardrail step was given, not chosen: picking a guardrail may replace them. */
const DEFAULT_GUARD_LABELS: readonly string[] = [
  '',
  NEW_GUARD_LABEL,
  ANSWER_GUARD_LABEL,
  'Guardrail',
  'Mask personal data',
];

export function isDefaultGuardLabel(label: string): boolean {
  return DEFAULT_GUARD_LABELS.includes(label.trim());
}

/** True once the workflow holds as many steps as it may: nothing can be added. */
export function atStepLimit(definition: WorkflowDefinition): boolean {
  return definition.nodes.length >= WORKFLOW_MAX_NODES;
}

function createNode(type: AddableNodeType, id: string, onAnswer: boolean): WorkflowNode {
  if (type === 'condition') return createConditionNode(id);
  // After the model a guardrail can only stop the answer.
  if (type === 'guard' && onAnswer) {
    return {
      ...createGuardNode(id),
      label: ANSWER_GUARD_LABEL,
      action: 'block',
      message: 'This answer was held back by a guardrail.',
    };
  }
  if (type === 'guard') return { ...createGuardNode(id), label: NEW_GUARD_LABEL };
  // A decision is set up for one side: it branches before the model, and judges the answer after.
  if (type === 'decision') return createDecisionNode(id, onAnswer ? 'response' : 'request');
  if (type === 'block') return { ...createBlockNode(id), label: NEW_BLOCK_LABEL };
  if (type === 'restore') return createRestoreNode(id);
  return createInferenceNode(id, null);
}

/**
 * The steps behind the model `node` belongs to (the model itself included),
 * or null when `node` runs before a model.
 */
function answerChain(definition: WorkflowDefinition, node: WorkflowNode): WorkflowNode[] | null {
  for (const model of definition.nodes) {
    if (model.type !== 'inference') continue;
    const chain: WorkflowNode[] = [model];
    let next = nodeById(definition, model.outputs.next ?? '');
    while (next && next.type !== 'inference' && !chain.includes(next)) {
      chain.push(next);
      next = nodeById(definition, next.outputs.next ?? '');
    }
    if (chain.includes(node)) return chain;
  }
  return null;
}

/** True for a step that works on the answer: it sits behind a model. */
export function isAnswerStep(definition: WorkflowDefinition, id: string): boolean {
  const node = nodeById(definition, id);
  return !!node && node.type !== 'inference' && answerChain(definition, node) !== null;
}

/**
 * The steps that can be added on a branch. Before the model: checks,
 * guardrails and decisions anywhere, and the steps that end a path (a model, a
 * refusal) only where the branch leads nowhere yet. After the model: the
 * guardrails and decisions that read the answer, and the Restore step once per
 * model. Nothing once the workflow is full.
 */
export function addableTypes(definition: WorkflowDefinition, at: PortRef): AddableNodeType[] {
  const parent = nodeById(definition, at.nodeId);
  if (!parent || !(at.port in parent.outputs) || atStepLimit(definition)) return [];
  const chain = answerChain(definition, parent);
  if (chain) {
    const onAnswer: AddableNodeType[] = ['guard', 'decision'];
    return chain.some((node) => node.type === 'restore') ? onAnswer : [...onAnswer, 'restore'];
  }
  const target = nodeById(definition, parent.outputs[at.port] ?? '');
  const before: AddableNodeType[] = ['guard', 'decision', 'condition'];
  return target ? before : [...before, 'inference', 'block'];
}

/** Drops every step no branch leads to any more. */
export function pruneUnreachable(definition: WorkflowDefinition): WorkflowDefinition {
  const reachable = new Set<string>();
  const visit = (id: string | null): void => {
    if (!id || reachable.has(id)) return;
    const node = nodeById(definition, id);
    if (!node) return;
    reachable.add(id);
    for (const target of Object.values(node.outputs)) visit(target);
  };
  visit(definition.start);
  return { ...definition, nodes: definition.nodes.filter((node) => reachable.has(node.id)) };
}

/**
 * Adds a step on a branch. Whatever the branch pointed to stays reachable
 * through the new step's "otherwise" output (false / next). A model or a
 * Block step ends the path, so it is only added where nothing follows.
 */
export function insertNode(
  definition: WorkflowDefinition,
  at: PortRef,
  type: AddableNodeType,
): { definition: WorkflowDefinition; nodeId: string } {
  const next = clone(definition);
  const parent = nodeById(next, at.nodeId);
  if (!parent || !(at.port in parent.outputs) || atStepLimit(definition)) {
    return { definition, nodeId: '' };
  }
  const created = createNode(type, newNodeId(next), answerChain(next, parent) !== null);
  // A model starts a new end of the flow: nothing that was there follows it.
  const passthrough = type === 'inference' ? null : workflowPassthroughPort(created);
  if (passthrough) created.outputs[passthrough] = parent.outputs[at.port] ?? null;
  parent.outputs[at.port] = created.id;
  next.nodes.push(created);
  return { definition: pruneUnreachable(next), nodeId: created.id };
}

/** The steps that end a path: several branches may lead to the same one. */
function endsPath(node: WorkflowNode): boolean {
  return node.type === 'inference' || node.type === 'block';
}

/** The step a branch starts from, when the branch runs before the model. */
function branchParent(definition: WorkflowDefinition, at: PortRef): WorkflowNode | undefined {
  const parent = nodeById(definition, at.nodeId);
  if (!parent || !(at.port in parent.outputs)) return undefined;
  // A model and what follows it read the answer, one step after the other: no branch to move.
  return answerChain(definition, parent) ? undefined : parent;
}

/**
 * Points a branch at a step that already exists: a model or a Block step,
 * which several branches can share. What only the branch led to is dropped.
 */
export function connectPort(
  definition: WorkflowDefinition,
  at: PortRef,
  targetId: string,
): WorkflowDefinition {
  const next = clone(definition);
  const parent = branchParent(next, at);
  const target = nodeById(next, targetId);
  if (!parent || !target || !endsPath(target)) return definition;
  parent.outputs[at.port] = target.id;
  return pruneUnreachable(next);
}

/** True when a branch leads to a step and can be cut from it. */
export function canDisconnect(definition: WorkflowDefinition, at: PortRef): boolean {
  const parent = branchParent(definition, at);
  return !!parent && nodeById(definition, parent.outputs[at.port] ?? '') !== undefined;
}

/** Leaves a branch open. The steps nothing leads to any more are dropped. */
export function disconnectPort(definition: WorkflowDefinition, at: PortRef): WorkflowDefinition {
  if (!canDisconnect(definition, at)) return definition;
  const next = clone(definition);
  nodeById(next, at.nodeId)!.outputs[at.port] = null;
  return pruneUnreachable(next);
}

/**
 * Removes a step. Branches that led to it continue with its "otherwise"
 * output; a removed model leaves those branches open.
 */
export function removeNode(definition: WorkflowDefinition, id: string): WorkflowDefinition {
  const target = nodeById(definition, id);
  if (!target || target.type === 'start') return definition;
  const next = clone(definition);
  // What follows a model runs on its answer: it cannot take the model's place.
  const passthrough = target.type === 'inference' ? null : workflowPassthroughPort(target);
  const heir = passthrough ? (target.outputs[passthrough] ?? null) : null;
  for (const node of next.nodes) {
    for (const port of Object.keys(node.outputs)) {
      if (node.outputs[port] === id) node.outputs[port] = heir;
    }
  }
  next.nodes = next.nodes.filter((node) => node.id !== id);
  return pruneUnreachable(next);
}

/**
 * Changes the settings of a step. A change of its branches (a Decision step
 * that loses an option) drops the steps nothing leads to any more.
 */
export function updateNode(
  definition: WorkflowDefinition,
  id: string,
  patch: Partial<WorkflowNode>,
): WorkflowDefinition {
  const next = {
    ...definition,
    nodes: definition.nodes.map((node) =>
      node.id === id ? ({ ...node, ...patch, id: node.id, type: node.type } as WorkflowNode) : node,
    ),
  };
  return patch.outputs ? pruneUnreachable(next) : next;
}

/** Swaps the two outputs of a step with two branches (an If step). */
export function swapBranches(definition: WorkflowDefinition, id: string): WorkflowDefinition {
  const node = nodeById(definition, id);
  if (!node) return definition;
  const ports = workflowPorts(node);
  const [first, second] = ports;
  if (ports.length !== 2 || !first || !second) return definition;
  const outputs = { [first]: node.outputs[second] ?? null, [second]: node.outputs[first] ?? null };
  return updateNode(definition, id, { outputs });
}

/**
 * The steps a branch can be sent to: the models and the Block steps of the
 * workflow, except the one it already leads to.
 */
export function connectableNodes(definition: WorkflowDefinition, at: PortRef): WorkflowNode[] {
  const parent = branchParent(definition, at);
  if (!parent) return [];
  const current = parent.outputs[at.port];
  return definition.nodes.filter((node) => endsPath(node) && node.id !== current);
}

/** True when a Block step is where the "unsure" branch of a Decision step leads. */
export function followsUnsure(definition: WorkflowDefinition, id: string): boolean {
  return definition.nodes.some((node) => node.type === 'decision' && node.outputs.unsure === id);
}

export function sameDefinition(a: WorkflowDefinition, b: WorkflowDefinition): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
