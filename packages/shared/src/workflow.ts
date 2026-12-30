import {
  WORKFLOW_DECISION_PREDICATE_PORTS,
  WORKFLOW_DECISION_UNSURE,
  decisionPorts,
  type WorkflowDecisionSettings,
  type WorkflowReads,
} from './workflow-decision';
import type { GuardrailProviderId } from './guardrails';

/**
 * Request workflow.
 *
 * A workflow is a small graph a request walks, one path at a time:
 *
 *   request -> steps before the model -> model -> steps after the model -> response
 *
 * Before the model, a step can branch (If, Decision), change the request
 * (Guardrail: mask or remove sensitive data) or end it (Guardrail or Block:
 * answer with a message, no provider is called). The model step names what
 * answers. After the model, a step changes the answer (Restore: put masked
 * values back).
 */
export const WORKFLOW_VERSION = 1 as const;
export const WORKFLOW_MAX_NODES = 40;
/** Branches of one If step, on top of `otherwise`. */
export const WORKFLOW_CONDITION_MAX_RULES = 20;
/** The branch of an If step taken when none of its rules holds. */
export const WORKFLOW_CONDITION_ELSE = 'else';

/** Request/response header carrying one metadata entry: `x-manifest-metadata-<key>`. */
export const WORKFLOW_METADATA_HEADER_PREFIX = 'x-manifest-metadata-';

export const WORKFLOW_NODE_TYPES = [
  'start',
  'condition',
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

/** `tag` reads a tag of the key: the caller cannot change it, unlike a header or the metadata. */
export const WORKFLOW_CONDITION_SOURCES = ['metadata', 'header', 'tag'] as const;
export type WorkflowConditionSource = (typeof WORKFLOW_CONDITION_SOURCES)[number];

export const WORKFLOW_CONDITION_OPERATORS = ['equals', 'contains', 'exists'] as const;
export type WorkflowConditionOperator = (typeof WORKFLOW_CONDITION_OPERATORS)[number];

/**
 * What a guardrail does with what it finds:
 *  - `mask`: replace each value with a placeholder (`[EMAIL_1]`) the Restore
 *    step can turn back into the value;
 *  - `redact`: replace it with a label (`[EMAIL]`), for good;
 *  - `block`: stop the request and answer with the guardrail's message.
 */
export const WORKFLOW_GUARD_ACTIONS = ['mask', 'redact', 'block'] as const;
export type WorkflowGuardAction = (typeof WORKFLOW_GUARD_ACTIONS)[number];

/** What a step does when its guardrail cannot answer: stop the request, or let it through. */
export const WORKFLOW_GUARD_FAILURE_MODES = ['block', 'continue'] as const;
export type WorkflowGuardFailureMode = (typeof WORKFLOW_GUARD_FAILURE_MODES)[number];

/**
 * A guardrail reads text. What it does with a request that carries an image,
 * a sound or a file it is not shown: let it through (`pass`), or stop it (`block`).
 */
export const WORKFLOW_GUARD_FILE_MODES = ['pass', 'block'] as const;
export type WorkflowGuardFileMode = (typeof WORKFLOW_GUARD_FILE_MODES)[number];

/** Answer of a Guardrail step that stops a request for a file it cannot read. */
export const WORKFLOW_UNREAD_FILES_MESSAGE =
  'This request carries an image or a file that could not be checked, so it was stopped.';

/**
 * Which route a model step uses: the key's default route (`routing`), or one of
 * its custom tiers (`tier`). A route is a model, its fallbacks, its parameters
 * and its response mode; it is stored with the key's routing, not in the workflow.
 */
export const WORKFLOW_MODEL_SOURCES = ['routing', 'tier'] as const;
export type WorkflowModelSource = (typeof WORKFLOW_MODEL_SOURCES)[number];

/**
 * Output ports per node type, in display order (the first one is the top
 * branch). An If step has one port per rule and a Decision step the ports of
 * its question: read them with `workflowPorts(node)`, which is right for every step.
 */
export const WORKFLOW_PORTS: Record<WorkflowNodeType, readonly string[]> = {
  start: ['next'],
  condition: [WORKFLOW_CONDITION_ELSE],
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
  condition: WORKFLOW_CONDITION_ELSE,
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

/** One branch of an If step: what it reads, and what it compares it with. */
export interface WorkflowConditionRule {
  /** The output port of the branch. */
  id: string;
  /** Name of the branch on the canvas. */
  label: string;
  source: WorkflowConditionSource;
  key: string;
  operator: WorkflowConditionOperator;
  value: string;
}

/**
 * An If step: its rules are checked in order and the first one that holds
 * gives the branch. When none does, the request takes `else` ("Otherwise").
 */
export interface WorkflowConditionNode extends WorkflowNodeBase {
  type: 'condition';
  rules: WorkflowConditionRule[];
}

/** The guardrail of the account's Guardrails page (Llama Guard, Presidio…) a Guardrail step calls. */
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
  /** The connected guardrail that checks the text. Null until one is picked: the step cannot run. */
  guardrail: WorkflowGuardrailRef | null;
  action: WorkflowGuardAction;
  /**
   * Before the model: what the guardrail reads. Masking and removing always
   * read the whole conversation, or a value of an earlier turn would leave.
   */
  reads: WorkflowReads;
  /** Before the model: a request with an image or a file the guardrail cannot read. Absent: `pass`. */
  files?: WorkflowGuardFileMode;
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
  /** Id of the custom tier, when `source` is `tier`. Null until one is chosen. */
  tier: string | null;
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
  if (node.type === 'decision') return decisionPorts(node);
  if (node.type === 'condition') return conditionPorts(node);
  return WORKFLOW_PORTS[node.type];
}

/** The branches of an If step: one per rule, then `else`. */
export function conditionPorts(node: Pick<WorkflowConditionNode, 'rules'>): string[] {
  return [...node.rules.map((rule) => rule.id), WORKFLOW_CONDITION_ELSE];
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
