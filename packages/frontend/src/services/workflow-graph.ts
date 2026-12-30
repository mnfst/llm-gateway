import {
  createBlockNode,
  createClassifierNode,
  createConditionNode,
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  workflowPassthroughPort,
  workflowPorts,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';

/** Step types a user can add. The request step is fixed. */
export type AddableNodeType =
  'condition' | 'classifier' | 'guard' | 'decision' | 'block' | 'inference' | 'restore';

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

function createNode(type: AddableNodeType, id: string, onAnswer: boolean): WorkflowNode {
  if (type === 'condition') return createConditionNode(id);
  if (type === 'classifier') return createClassifierNode(id);
  // After the model a guardrail can only stop the answer.
  if (type === 'guard' && onAnswer) {
    return {
      ...createGuardNode(id),
      label: 'Check the answer',
      action: 'block',
      message: 'This answer was held back by a guardrail.',
    };
  }
  if (type === 'guard') return createGuardNode(id);
  // A decision is set up for one side: it branches before the model, and judges the answer after.
  if (type === 'decision') return createDecisionNode(id, onAnswer ? 'response' : 'request');
  if (type === 'block') return createBlockNode(id);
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
 * model.
 */
export function addableTypes(definition: WorkflowDefinition, at: PortRef): AddableNodeType[] {
  const parent = nodeById(definition, at.nodeId);
  if (!parent || !(at.port in parent.outputs)) return [];
  const chain = answerChain(definition, parent);
  if (chain) {
    const onAnswer: AddableNodeType[] = ['guard', 'decision'];
    return chain.some((node) => node.type === 'restore') ? onAnswer : [...onAnswer, 'restore'];
  }
  const target = nodeById(definition, parent.outputs[at.port] ?? '');
  const before: AddableNodeType[] = ['guard', 'decision', 'classifier', 'condition'];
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
 * through the new step's "otherwise" output (false / no / next). A model or a
 * Block step ends the path, so it is only added where nothing follows.
 */
export function insertNode(
  definition: WorkflowDefinition,
  at: PortRef,
  type: AddableNodeType,
): { definition: WorkflowDefinition; nodeId: string } {
  const next = clone(definition);
  const parent = nodeById(next, at.nodeId);
  if (!parent || !(at.port in parent.outputs)) return { definition, nodeId: '' };
  const created = createNode(type, newNodeId(next), answerChain(next, parent) !== null);
  // A model starts a new end of the flow: nothing that was there follows it.
  const passthrough = type === 'inference' ? null : workflowPassthroughPort(created);
  if (passthrough) created.outputs[passthrough] = parent.outputs[at.port] ?? null;
  parent.outputs[at.port] = created.id;
  next.nodes.push(created);
  return { definition: pruneUnreachable(next), nodeId: created.id };
}

/** Points a branch at a step that already exists (two branches, one model). */
export function connectPort(
  definition: WorkflowDefinition,
  at: PortRef,
  targetId: string,
): WorkflowDefinition {
  const next = clone(definition);
  const parent = nodeById(next, at.nodeId);
  const target = nodeById(next, targetId);
  if (!parent || !target || target.type !== 'inference' || !(at.port in parent.outputs)) {
    return definition;
  }
  parent.outputs[at.port] = target.id;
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

/** Swaps the two outputs of an If or AI check step. */
export function swapBranches(definition: WorkflowDefinition, id: string): WorkflowDefinition {
  const node = nodeById(definition, id);
  if (!node) return definition;
  const ports = workflowPorts(node);
  const [first, second] = ports;
  if (ports.length !== 2 || !first || !second) return definition;
  const outputs = { [first]: node.outputs[second] ?? null, [second]: node.outputs[first] ?? null };
  return updateNode(definition, id, { outputs });
}

/** Model steps a branch can be connected to. */
export function connectableNodes(definition: WorkflowDefinition): WorkflowNode[] {
  return definition.nodes.filter((node) => node.type === 'inference');
}

export function sameDefinition(a: WorkflowDefinition, b: WorkflowDefinition): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
