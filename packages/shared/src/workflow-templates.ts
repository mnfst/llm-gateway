import type { ModelRoute } from './model-route';
import { WORKFLOW_LIMITS } from './workflow-validate-helpers';
import {
  WORKFLOW_PORTS,
  WORKFLOW_VERSION,
  type WorkflowBlockNode,
  type WorkflowClassifierNode,
  type WorkflowConditionNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowInferenceNode,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowRestoreNode,
} from './workflow';

export const WORKFLOW_PRIVATE_KEY = 'private';
export const WORKFLOW_PRIVATE_VALUE = 'true';

/** The three checks of the privacy policy: health, emotional state, harm. */
export const WORKFLOW_DEFAULT_QUESTIONS: readonly string[] = [
  'Does the user describe being sick, injured, or having a health problem or symptom?',
  'Does the user describe being sad, anxious, depressed, or emotionally unwell?',
  'Does the user describe being a victim of violence, abuse, or harassment?',
];
export const WORKFLOW_DEFAULT_INSTRUCTION = 'Apply a low tolerance threshold.';

export const WORKFLOW_DEFAULT_GUARD_MESSAGE =
  'This request was stopped because it contains data that must not leave your organization.';
export const WORKFLOW_DEFAULT_BLOCK_MESSAGE = 'This request is not allowed here.';

export const WORKFLOW_NODE_LABELS: Record<WorkflowNodeType, string> = {
  start: 'Request',
  condition: 'If',
  classifier: 'AI check',
  guard: 'Guardrail',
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

export function createClassifierNode(id: string): WorkflowClassifierNode {
  return {
    id,
    type: 'classifier',
    label: WORKFLOW_NODE_LABELS.classifier,
    route: null,
    questions: [...WORKFLOW_DEFAULT_QUESTIONS],
    instruction: WORKFLOW_DEFAULT_INSTRUCTION,
    threshold: WORKFLOW_LIMITS.thresholdDefault,
    timeoutMs: WORKFLOW_LIMITS.timeoutDefault,
    onError: 'yes',
    outputs: emptyOutputs('classifier'),
  };
}

/** A guardrail that masks the personal data a pattern can find. */
export function createGuardNode(id: string): WorkflowGuardNode {
  return {
    id,
    type: 'guard',
    label: 'Mask personal data',
    guardrail: null,
    detectors: ['email', 'phone', 'credit_card', 'iban'],
    terms: [],
    ai: null,
    action: 'mask',
    message: WORKFLOW_DEFAULT_GUARD_MESSAGE,
    outputs: emptyOutputs('guard'),
  };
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

function startNode(next: string): WorkflowNode {
  return { id: 'request', type: 'start', label: WORKFLOW_NODE_LABELS.start, outputs: { next } };
}

function workflow(nodes: WorkflowNode[]): WorkflowDefinition {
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

/** Secrets never leave: a request that carries an API key or a card number is refused. */
export function createSecretBlockWorkflow(): WorkflowDefinition {
  const guard: WorkflowGuardNode = {
    ...createGuardNode('secrets'),
    label: 'Block secrets',
    detectors: ['secret', 'credit_card'],
    action: 'block',
    message: 'This request was stopped: it contains an API key, a token or a card number.',
    outputs: { next: 'model' },
  };
  return workflow([startNode('secrets'), guard, createInferenceNode('model', null)]);
}

/** A model answers yes or no about the message; a yes is refused. */
export function createTopicBlockWorkflow(classifier: ModelRoute | null): WorkflowDefinition {
  const check: WorkflowClassifierNode = {
    ...createClassifierNode('topic-check'),
    label: 'Off-limits topic?',
    route: classifier,
    questions: ['Does the user ask for legal, medical or financial advice?'],
    instruction: 'Answer yes only when the request is clearly about the topic.',
    threshold: 0.5,
    // A general chat model answers in a second or two, not in milliseconds.
    timeoutMs: 6000,
    onError: 'no',
    outputs: { yes: 'refuse', no: 'model' },
  };
  const refuse: WorkflowBlockNode = {
    ...createBlockNode('refuse'),
    message: 'I cannot help with that topic here. Please contact a qualified professional.',
  };
  return workflow([startNode(check.id), check, refuse, createInferenceNode('model', null)]);
}

export interface PrivacyWorkflowRoutes {
  standard: ModelRoute | null;
  private: ModelRoute | null;
  classifier: ModelRoute | null;
}

/**
 * Privacy routing: a conversation already marked private goes straight to the
 * private model; otherwise the classifier decides, and the private model marks
 * the response so the caller sends the mark back on every later turn.
 */
export function createPrivacyWorkflow(routes: PrivacyWorkflowRoutes): WorkflowDefinition {
  const marked: WorkflowConditionNode = {
    ...createConditionNode('already-private'),
    label: 'Already private?',
    key: WORKFLOW_PRIVATE_KEY,
    value: WORKFLOW_PRIVATE_VALUE,
    outputs: { true: 'private', false: 'privacy-check' },
  };
  const check: WorkflowClassifierNode = {
    ...createClassifierNode('privacy-check'),
    label: 'Private matter?',
    route: routes.classifier,
    outputs: { yes: 'private', no: 'standard' },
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

export const WORKFLOW_TEMPLATE_IDS = ['masking', 'secrets', 'topic', 'privacy'] as const;
export type WorkflowTemplateId = (typeof WORKFLOW_TEMPLATE_IDS)[number];

export interface WorkflowTemplate {
  id: WorkflowTemplateId;
  name: string;
  description: string;
}

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: 'masking',
    name: 'Mask personal data',
    description:
      'Emails, phone numbers, cards and bank accounts are replaced before the request leaves, and put back in the answer.',
  },
  {
    id: 'secrets',
    name: 'Block secrets',
    description: 'A request that carries an API key, a token or a card number is refused.',
  },
  {
    id: 'topic',
    name: 'Refuse a topic',
    description: 'A model checks each request against your policy. A match gets a fixed answer.',
  },
  {
    id: 'privacy',
    name: 'Private conversations',
    description: 'A model spots sensitive conversations and sends them to a model you trust.',
  },
];

/** A fresh copy of a template. The model steps follow the key's routing until one is chosen. */
export function createWorkflowFromTemplate(id: WorkflowTemplateId): WorkflowDefinition {
  if (id === 'masking') return createMaskingWorkflow();
  if (id === 'secrets') return createSecretBlockWorkflow();
  if (id === 'topic') return createTopicBlockWorkflow(null);
  return createPrivacyWorkflow({ standard: null, private: null, classifier: null });
}
