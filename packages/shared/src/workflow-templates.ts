import type { ModelRoute } from './model-route';
import { WORKFLOW_DECISION_LIMITS, decisionPorts } from './workflow-decision';
import {
  WORKFLOW_PORTS,
  WORKFLOW_VERSION,
  type WorkflowBlockNode,
  type WorkflowConditionNode,
  type WorkflowDecisionNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowInferenceNode,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowRestoreNode,
} from './workflow';

export const WORKFLOW_PRIVATE_KEY = 'private';
export const WORKFLOW_PRIVATE_VALUE = 'true';

export const WORKFLOW_DEFAULT_GUARD_MESSAGE =
  'This request was stopped because it contains data that must not leave your organization.';
export const WORKFLOW_DEFAULT_BLOCK_MESSAGE = 'This request is not allowed here.';

export const WORKFLOW_NODE_LABELS: Record<WorkflowNodeType, string> = {
  start: 'Request',
  condition: 'If',
  guard: 'Guardrail',
  decision: 'Decision',
  inference: 'Model',
  restore: 'Restore',
  block: 'Block',
};

function emptyOutputs(type: WorkflowNodeType): Record<string, string | null> {
  return Object.fromEntries(WORKFLOW_PORTS[type].map((port) => [port, null]));
}

export function createConditionNode(id: string): WorkflowConditionNode {
  return {
    id,
    type: 'condition',
    label: WORKFLOW_NODE_LABELS.condition,
    source: 'metadata',
    key: '',
    operator: 'equals',
    value: '',
    outputs: emptyOutputs('condition'),
  };
}

/** A Guardrail step that masks what its guardrail finds. The guardrail is picked in the editor. */
export function createGuardNode(id: string): WorkflowGuardNode {
  return {
    id,
    type: 'guard',
    label: 'Mask personal data',
    guardrail: null,
    action: 'mask',
    reads: 'conversation',
    files: 'pass',
    message: WORKFLOW_DEFAULT_GUARD_MESSAGE,
    outputs: emptyOutputs('guard'),
  };
}

/**
 * A yes/no Decision step. Before the model it branches three ways; after it,
 * it lets the answer through, holds it for a person, or stops it.
 */
export function createDecisionNode(
  id: string,
  place: WorkflowDecisionNode['place'] = 'request',
): WorkflowDecisionNode {
  const onAnswer = place === 'response';
  const settings = {
    decision: null,
    place,
    reads: 'latest' as const,
    kind: 'predicate' as const,
    instructions: '',
    yesAt: WORKFLOW_DECISION_LIMITS.yesAtDefault,
    noBelow: WORKFLOW_DECISION_LIMITS.noBelowDefault,
    choices: [],
    minConfidence: WORKFLOW_DECISION_LIMITS.minConfidenceDefault,
    message: onAnswer ? 'This answer was stopped by a policy.' : '',
    reviewMessage: onAnswer ? 'This answer is held until a person has reviewed it.' : '',
  };
  const outputs = Object.fromEntries(decisionPorts(settings).map((port) => [port, null]));
  return { id, type: 'decision', label: WORKFLOW_NODE_LABELS.decision, ...settings, outputs };
}

/** A model step that follows the key's routing, or names its own model. */
export function createInferenceNode(id: string, route: ModelRoute | null): WorkflowInferenceNode {
  return {
    id,
    type: 'inference',
    label: WORKFLOW_NODE_LABELS.inference,
    source: route ? 'model' : 'routing',
    route,
    metadata: {},
    outputs: emptyOutputs('inference'),
  };
}

export function createRestoreNode(id: string): WorkflowRestoreNode {
  return { id, type: 'restore', label: 'Restore data', outputs: emptyOutputs('restore') };
}

export function createBlockNode(id: string): WorkflowBlockNode {
  return {
    id,
    type: 'block',
    label: WORKFLOW_NODE_LABELS.block,
    message: WORKFLOW_DEFAULT_BLOCK_MESSAGE,
    outputs: emptyOutputs('block'),
  };
}

export function startNode(next: string): WorkflowNode {
  return { id: 'request', type: 'start', label: WORKFLOW_NODE_LABELS.start, outputs: { next } };
}

export function workflow(nodes: WorkflowNode[]): WorkflowDefinition {
  return { version: WORKFLOW_VERSION, start: 'request', nodes };
}

/** The workflow every key starts with: the request goes straight to the key's routing. */
export function createDefaultWorkflow(): WorkflowDefinition {
  return workflow([startNode('model'), createInferenceNode('model', null)]);
}

/**
 * Data protection: personal data is replaced with placeholders before the
 * request leaves, and put back in the answer. The provider never sees it.
 */
export function createMaskingWorkflow(): WorkflowDefinition {
  return workflow([
    startNode('mask'),
    { ...createGuardNode('mask'), outputs: { next: 'model' } },
    { ...createInferenceNode('model', null), outputs: { next: 'restore' } },
    createRestoreNode('restore'),
  ]);
}

export interface PrivacyWorkflowRoutes {
  standard: ModelRoute | null;
  private: ModelRoute | null;
}

/**
 * Privacy routing: a conversation already marked private goes straight to the
 * private model; otherwise a decision model says whether it is, a doubt counts
 * as private, and the private model marks the response so the caller sends the
 * mark back on every later turn.
 */
export function createPrivacyWorkflow(routes: PrivacyWorkflowRoutes): WorkflowDefinition {
  const marked: WorkflowConditionNode = {
    ...createConditionNode('already-private'),
    label: 'Already private?',
    key: WORKFLOW_PRIVATE_KEY,
    value: WORKFLOW_PRIVATE_VALUE,
    outputs: { true: 'private', false: 'privacy-check' },
  };
  const check: WorkflowDecisionNode = {
    ...createDecisionNode('privacy-check'),
    label: 'Private matter?',
    instructions:
      'Does the user talk about their health, their emotional state, or being a victim of violence, abuse or harassment?',
    outputs: { yes: 'private', unsure: 'private', no: 'standard' },
  };
  const privateModel: WorkflowInferenceNode = {
    ...createInferenceNode('private', routes.private),
    source: 'model',
    label: 'Private model',
    metadata: { [WORKFLOW_PRIVATE_KEY]: WORKFLOW_PRIVATE_VALUE },
  };
  const standard = { ...createInferenceNode('standard', routes.standard), label: 'Standard model' };
  return workflow([startNode(marked.id), marked, check, privateModel, standard]);
}
