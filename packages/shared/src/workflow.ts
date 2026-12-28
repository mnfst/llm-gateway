import {
  WORKFLOW_DECISION_PREDICATE_PORTS,
  WORKFLOW_DECISION_UNSURE,
  decisionPorts,
  type WorkflowDecisionSettings,
} from './workflow-decision';
import type { GuardrailProviderId } from './guardrails';
import type { ModelRoute } from './model-route';
import type { WorkflowDetectorId } from './workflow-detectors';

/**
 * Request workflow (proof of concept).
 *
 * A workflow is a small graph a request walks, one path at a time:
 *
 *   request -> steps before the model -> model -> steps after the model -> response
 *
 * Before the model, a step can branch (If, AI check), change the request
 * (Guardrail: mask or remove sensitive data) or end it (Guardrail or Block:
 * answer with a message, no provider is called). The model step names what
 * answers. After the model, a step changes the answer (Restore: put masked
 * values back).
 */
export const WORKFLOW_VERSION = 1 as const;
export const WORKFLOW_MAX_NODES = 24;

/** Request/response header carrying one metadata entry: `x-manifest-metadata-<key>`. */
export const WORKFLOW_METADATA_HEADER_PREFIX = 'x-manifest-metadata-';

export const WORKFLOW_NODE_TYPES = [
  'start',
  'condition',
  'classifier',
  'guard',
  'decision',
  'inference',
  'restore',
  'block',
] as const;
export type WorkflowNodeType = (typeof WORKFLOW_NODE_TYPES)[number];

/** Where a step runs: on the request, before the model, or on its answer. */
export type WorkflowPhase = 'request' | 'response';

/** Step types that only make sense on the answer, after a model step. */
export const WORKFLOW_RESPONSE_NODE_TYPES: readonly WorkflowNodeType[] = ['restore'];

/** Step types that work on the request (before the model) and on the answer (after it). */
export const WORKFLOW_BOTH_PHASES_NODE_TYPES: readonly WorkflowNodeType[] = ['guard', 'decision'];

export const WORKFLOW_CONDITION_SOURCES = ['metadata', 'header'] as const;
export type WorkflowConditionSource = (typeof WORKFLOW_CONDITION_SOURCES)[number];

export const WORKFLOW_CONDITION_OPERATORS = ['equals', 'contains', 'exists'] as const;
export type WorkflowConditionOperator = (typeof WORKFLOW_CONDITION_OPERATORS)[number];

export const WORKFLOW_CLASSIFIER_FAILURE_OUTPUTS = ['yes', 'no'] as const;
export type WorkflowClassifierFailureOutput = (typeof WORKFLOW_CLASSIFIER_FAILURE_OUTPUTS)[number];

/**
 * What a guardrail does with what it finds:
 *  - `mask`: replace each value with a placeholder (`[EMAIL_1]`) the Restore
 *    step can turn back into the value;
 *  - `redact`: replace it with a label (`[EMAIL]`), for good;
 *  - `block`: stop the request and answer with the guardrail's message.
 */
export const WORKFLOW_GUARD_ACTIONS = ['mask', 'redact', 'block'] as const;
export type WorkflowGuardAction = (typeof WORKFLOW_GUARD_ACTIONS)[number];

/** What a guardrail does when its detection model fails: stop the request, or let it through. */
export const WORKFLOW_GUARD_FAILURE_MODES = ['block', 'continue'] as const;
export type WorkflowGuardFailureMode = (typeof WORKFLOW_GUARD_FAILURE_MODES)[number];

/** Kinds of values a detection model is asked to find. */
export const WORKFLOW_AI_ENTITY_KINDS = ['person', 'organization', 'address'] as const;
export type WorkflowAiEntityKind = (typeof WORKFLOW_AI_ENTITY_KINDS)[number];

/** Which model a model step uses: the key's own routing, or one chosen on the step. */
export const WORKFLOW_MODEL_SOURCES = ['routing', 'model'] as const;
export type WorkflowModelSource = (typeof WORKFLOW_MODEL_SOURCES)[number];

/**
 * Output ports per node type, in display order (the first one is the top
 * branch). A Decision step has the ports of its question: read them with
 * `workflowPorts(node)`, which is right for every step.
 */
export const WORKFLOW_PORTS: Record<WorkflowNodeType, readonly string[]> = {
  start: ['next'],
  condition: ['true', 'false'],
  classifier: ['yes', 'no'],
  guard: ['next'],
  decision: WORKFLOW_DECISION_PREDICATE_PORTS,
  inference: ['next'],
  restore: ['next'],
  block: [],
};

/**
 * Port that keeps the existing downstream path when a node is inserted on an
 * edge or removed from the graph: the "otherwise, carry on" branch.
 */
export const WORKFLOW_PASSTHROUGH_PORT: Record<WorkflowNodeType, string | null> = {
  start: 'next',
  condition: 'false',
  classifier: 'no',
  guard: 'next',
  decision: 'no',
  inference: 'next',
  restore: 'next',
  block: null,
};

/** Steps whose unconnected output means "the response": nothing has to follow them. */
export const WORKFLOW_ENDS_ON_RESPONSE: readonly WorkflowNodeType[] = ['inference', 'restore'];

interface WorkflowNodeBase {
  id: string;
  label: string;
  /** Target node id per output port; null while the branch is not connected. */
  outputs: Record<string, string | null>;
}

export interface WorkflowStartNode extends WorkflowNodeBase {
  type: 'start';
}

export interface WorkflowConditionNode extends WorkflowNodeBase {
  type: 'condition';
  source: WorkflowConditionSource;
  key: string;
  operator: WorkflowConditionOperator;
  value: string;
}

export interface WorkflowClassifierNode extends WorkflowNodeBase {
  type: 'classifier';
  /** Model that answers the question with yes or no. */
  route: ModelRoute | null;
  /**
   * Yes/no questions about the message, asked in parallel. The step answers
   * "yes" when the highest score of any of them is above the threshold.
   */
  questions: string[];
  /** Context and strictness given to the classifier. */
  instruction: string;
  /** The "yes" branch is taken when the score is above this value (0 to 1). */
  threshold: number;
  timeoutMs: number;
  /** Branch taken when the classifier fails or times out. */
  onError: WorkflowClassifierFailureOutput;
}

/** A model that reads the conversation and lists the values a pattern cannot find. */
export interface WorkflowGuardAiDetection {
  route: ModelRoute | null;
  kinds: WorkflowAiEntityKind[];
  timeoutMs: number;
  onError: WorkflowGuardFailureMode;
}

/**
 * A guardrail of the account's Guardrails page (Llama Guard, Presidio…), which
 * a Guardrail step calls instead of the gateway's own patterns.
 */
export interface WorkflowGuardrailRef {
  /** Id of the connection. */
  id: string;
  provider: GuardrailProviderId;
  timeoutMs: number;
  /** When the guardrail cannot be reached: stop the request, or let it through. */
  onError: WorkflowGuardFailureMode;
}

export interface WorkflowGuardNode extends WorkflowNodeBase {
  type: 'guard';
  /** The connected guardrail that checks the text. Null: the built-in patterns below. */
  guardrail: WorkflowGuardrailRef | null;
  /** Built-in pattern detectors switched on. */
  detectors: WorkflowDetectorId[];
  /** Exact names or words to treat as sensitive, whatever their shape. */
  terms: string[];
  /** Optional: a model finds names, organizations or addresses. */
  ai: WorkflowGuardAiDetection | null;
  action: WorkflowGuardAction;
  /** Answer sent to the caller when the action is `block`. */
  message: string;
}

/** A decision model answers a typed question, and the workflow branches on the answer. */
export interface WorkflowDecisionNode extends WorkflowNodeBase, WorkflowDecisionSettings {
  type: 'decision';
}

export interface WorkflowInferenceNode extends WorkflowNodeBase {
  type: 'inference';
  source: WorkflowModelSource;
  /** The model, when `source` is `model`. Ignored for `routing`. */
  route: ModelRoute | null;
  /** Returned with the response so the caller can send it back on the next turn. */
  metadata: Record<string, string>;
}

export interface WorkflowRestoreNode extends WorkflowNodeBase {
  type: 'restore';
}

export interface WorkflowBlockNode extends WorkflowNodeBase {
  type: 'block';
  /** Answer sent to the caller. */
  message: string;
}

export type WorkflowNode =
  | WorkflowStartNode
  | WorkflowConditionNode
  | WorkflowClassifierNode
  | WorkflowGuardNode
  | WorkflowDecisionNode
  | WorkflowInferenceNode
  | WorkflowRestoreNode
  | WorkflowBlockNode;

export interface WorkflowDefinition {
  version: typeof WORKFLOW_VERSION;
  start: string;
  nodes: WorkflowNode[];
}

/** The output ports of a step, in display order. */
export function workflowPorts(node: WorkflowNode): readonly string[] {
  return node.type === 'decision' ? decisionPorts(node) : WORKFLOW_PORTS[node.type];
}

/**
 * The port that keeps the downstream path when a step is inserted on an edge
 * or removed: "nothing to report, carry on". Null for a step that ends a path.
 */
export function workflowPassthroughPort(node: WorkflowNode): string | null {
  if (node.type !== 'decision') return WORKFLOW_PASSTHROUGH_PORT[node.type];
  if (node.place === 'response') return 'next';
  return node.kind === 'predicate' ? 'no' : (node.choices[0]?.value ?? WORKFLOW_DECISION_UNSURE);
}

export function findWorkflowNode(
  definition: WorkflowDefinition,
  id: string | null | undefined,
): WorkflowNode | undefined {
  if (!id) return undefined;
  return definition.nodes.find((node) => node.id === id);
}

export function workflowMetadataHeader(key: string): string {
  return `${WORKFLOW_METADATA_HEADER_PREFIX}${key.toLowerCase()}`;
}

/** Trimmed, case-insensitive comparison: `True` and ` true ` both match `true`. */
export function evaluateWorkflowCondition(
  node: Pick<WorkflowConditionNode, 'operator' | 'value'>,
  actual: string | undefined,
): boolean {
  const left = (actual ?? '').trim().toLowerCase();
  if (node.operator === 'exists') return left.length > 0;
  const right = node.value.trim().toLowerCase();
  if (node.operator === 'contains') return right.length > 0 && left.includes(right);
  return left === right;
}

/** Steps reachable before any model step, and steps reachable behind one. */
export interface WorkflowReach {
  before: Set<string>;
  after: Set<string>;
}

export function workflowReach(definition: WorkflowDefinition): WorkflowReach {
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));
  const reach: WorkflowReach = { before: new Set(), after: new Set() };
  const visit = (id: string | null | undefined, crossed: boolean): void => {
    const node = id ? byId.get(id) : undefined;
    const seen = crossed ? reach.after : reach.before;
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    const next = crossed || node.type === 'inference';
    for (const target of Object.values(node.outputs)) visit(target, next);
  };
  visit(definition.start, false);
  return reach;
}

/** Where a step runs. A step reached both ways counts as `request`; it is flagged as misplaced. */
export function workflowPhaseOf(reach: WorkflowReach, id: string): WorkflowPhase {
  return reach.after.has(id) && !reach.before.has(id) ? 'response' : 'request';
}
