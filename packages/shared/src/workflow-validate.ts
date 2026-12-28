import { GUARDRAIL_CHECK_PROVIDER_IDS } from './guardrails';
import { isModelRoute, type ModelRoute } from './model-route';
import {
  WORKFLOW_AI_ENTITY_KINDS,
  WORKFLOW_CLASSIFIER_FAILURE_OUTPUTS,
  WORKFLOW_CONDITION_OPERATORS,
  WORKFLOW_CONDITION_SOURCES,
  WORKFLOW_GUARD_ACTIONS,
  WORKFLOW_GUARD_FAILURE_MODES,
  WORKFLOW_MAX_NODES,
  WORKFLOW_MODEL_SOURCES,
  WORKFLOW_NODE_TYPES,
  WORKFLOW_PORTS,
  WORKFLOW_VERSION,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowNodeType,
} from './workflow';
import { WORKFLOW_DETECTORS } from './workflow-detectors';
import { parseDecisionOutputs, parseDecisionSettings } from './workflow-validate-decision';
import {
  WORKFLOW_LIMITS,
  WorkflowParseError,
  asRecord,
  clampNumber,
  fail,
  listOf,
  oneOf,
  text,
} from './workflow-validate-helpers';

export { WORKFLOW_LIMITS } from './workflow-validate-helpers';

const NODE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
export const WORKFLOW_METADATA_KEY_RE = /^[a-z0-9_-]{1,32}$/;
export const WORKFLOW_HEADER_KEY_RE = /^[a-z0-9-]{1,64}$/;
/** Visible ASCII only: metadata values also travel as HTTP header values. */
export const WORKFLOW_METADATA_VALUE_RE = /^[\x20-\x7E]{1,128}$/;

export type WorkflowParseResult =
  { ok: true; definition: WorkflowDefinition } | { ok: false; error: string };

type NodeOf<T extends WorkflowNodeType> = Extract<WorkflowNode, { type: T }>;
type NodeBase = Pick<WorkflowNode, 'id' | 'label' | 'outputs'>;
type RawNode = Record<string, unknown>;

function parseRoute(value: unknown, what: string): ModelRoute | null {
  if (value === undefined || value === null) return null;
  if (!isModelRoute(value)) fail(`${what} has an invalid model`);
  const keyLabel = typeof value.keyLabel === 'string' ? value.keyLabel : null;
  return { provider: value.provider, authType: value.authType, model: value.model, keyLabel };
}

function parseMetadata(value: unknown, what: string): Record<string, string> {
  if (value === undefined || value === null) return {};
  const entries = Object.entries(asRecord(value, `${what} metadata`));
  if (entries.length > WORKFLOW_LIMITS.metadataEntries) {
    fail(`${what} has more than ${WORKFLOW_LIMITS.metadataEntries} metadata entries`);
  }
  const metadata: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = rawKey.trim().toLowerCase();
    if (!WORKFLOW_METADATA_KEY_RE.test(key)) {
      fail(`${what}: metadata key "${rawKey}" may only use a-z, 0-9, "-" and "_"`);
    }
    if (typeof rawValue !== 'string' || !WORKFLOW_METADATA_VALUE_RE.test(rawValue.trim())) {
      fail(`${what}: metadata value for "${key}" must be 1 to 128 plain characters`);
    }
    metadata[key] = rawValue.trim();
  }
  return metadata;
}

function parseConditionKey(raw: unknown, source: string, what: string): string {
  const key = text(raw, 64, `${what} key`).toLowerCase();
  if (key === '') return key;
  const pattern = source === 'header' ? WORKFLOW_HEADER_KEY_RE : WORKFLOW_METADATA_KEY_RE;
  if (!pattern.test(key)) fail(`${what}: "${key}" is not a valid ${source} name`);
  return key;
}

function parseOutputs(value: unknown, type: WorkflowNodeType): Record<string, string | null> {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const outputs: Record<string, string | null> = {};
  for (const port of WORKFLOW_PORTS[type]) {
    const target = raw[port];
    outputs[port] = typeof target === 'string' && target !== '' ? target : null;
  }
  return outputs;
}

function parseCondition(base: NodeBase, raw: RawNode, what: string): NodeOf<'condition'> {
  const source = oneOf(raw.source, WORKFLOW_CONDITION_SOURCES, `${what} source`);
  return {
    ...base,
    type: 'condition',
    source,
    key: parseConditionKey(raw.key, source, what),
    operator: oneOf(raw.operator, WORKFLOW_CONDITION_OPERATORS, `${what} operator`),
    value: text(raw.value, WORKFLOW_LIMITS.value, `${what} value`),
  };
}

function parseClassifier(base: NodeBase, raw: RawNode, what: string): NodeOf<'classifier'> {
  const { timeoutMin, timeoutMax, timeoutDefault, thresholdDefault } = WORKFLOW_LIMITS;
  // A workflow saved with a single `question` is still read.
  const questions = Array.isArray(raw.questions) ? raw.questions : [raw.question];
  return {
    ...base,
    type: 'classifier',
    route: parseRoute(raw.route, what),
    questions: listOf(
      questions,
      WORKFLOW_LIMITS.questions,
      WORKFLOW_LIMITS.text,
      `${what} question`,
    ),
    instruction: text(raw.instruction, WORKFLOW_LIMITS.text, `${what} instruction`),
    threshold: clampNumber(raw.threshold, 0, 1, thresholdDefault),
    timeoutMs: Math.round(clampNumber(raw.timeoutMs, timeoutMin, timeoutMax, timeoutDefault)),
    onError: oneOf(raw.onError, WORKFLOW_CLASSIFIER_FAILURE_OUTPUTS, `${what} failure branch`),
  };
}

function parseAiDetection(value: unknown, what: string): NodeOf<'guard'>['ai'] {
  if (value === undefined || value === null) return null;
  const raw = asRecord(value, `${what} detection model`);
  const { aiTimeoutMin, aiTimeoutMax, aiTimeoutDefault } = WORKFLOW_LIMITS;
  const kinds = Array.isArray(raw.kinds) ? raw.kinds : [];
  return {
    route: parseRoute(raw.route, what),
    kinds: [...new Set(kinds.map((k) => oneOf(k, WORKFLOW_AI_ENTITY_KINDS, `${what} kind`)))],
    timeoutMs: Math.round(clampNumber(raw.timeoutMs, aiTimeoutMin, aiTimeoutMax, aiTimeoutDefault)),
    onError: oneOf(raw.onError, WORKFLOW_GUARD_FAILURE_MODES, `${what} failure mode`),
  };
}

function parseGuardrailRef(value: unknown, what: string): NodeOf<'guard'>['guardrail'] {
  if (value === undefined || value === null) return null;
  const raw = asRecord(value, `${what} guardrail`);
  const { aiTimeoutMin, aiTimeoutMax, aiTimeoutDefault } = WORKFLOW_LIMITS;
  const id = text(raw.id, WORKFLOW_LIMITS.value, `${what} guardrail`);
  if (id === '') fail(`${what} guardrail is missing`);
  return {
    id,
    provider: oneOf(raw.provider, GUARDRAIL_CHECK_PROVIDER_IDS, `${what} guardrail provider`),
    timeoutMs: Math.round(clampNumber(raw.timeoutMs, aiTimeoutMin, aiTimeoutMax, aiTimeoutDefault)),
    onError: oneOf(raw.onError, WORKFLOW_GUARD_FAILURE_MODES, `${what} failure mode`),
  };
}

function parseGuard(base: NodeBase, raw: RawNode, what: string): NodeOf<'guard'> {
  const detectors = Array.isArray(raw.detectors) ? raw.detectors : [];
  const terms = listOf(raw.terms, WORKFLOW_LIMITS.terms, WORKFLOW_LIMITS.term, `${what} word`);
  if (terms.some((term) => term.length < WORKFLOW_LIMITS.termMin)) {
    fail(`${what} word is shorter than ${WORKFLOW_LIMITS.termMin} characters`);
  }
  return {
    ...base,
    type: 'guard',
    guardrail: parseGuardrailRef(raw.guardrail, what),
    detectors: [...new Set(detectors.map((d) => oneOf(d, WORKFLOW_DETECTORS, `${what} detector`)))],
    terms: [...new Set(terms)],
    ai: parseAiDetection(raw.ai, what),
    action: oneOf(raw.action, WORKFLOW_GUARD_ACTIONS, `${what} action`),
    message: text(raw.message, WORKFLOW_LIMITS.text, `${what} message`),
  };
}

function parseInference(base: NodeBase, raw: RawNode, what: string): NodeOf<'inference'> {
  const route = parseRoute(raw.route, what);
  // A workflow saved before the step could follow the key's routing named its model.
  const fallback = route ? 'model' : 'routing';
  const source =
    raw.source === undefined
      ? fallback
      : oneOf(raw.source, WORKFLOW_MODEL_SOURCES, `${what} model`);
  return { ...base, type: 'inference', source, route, metadata: parseMetadata(raw.metadata, what) };
}

function parseNode(value: unknown): WorkflowNode {
  const raw = asRecord(value, 'Each step');
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!NODE_ID_RE.test(id)) fail('Each step needs a valid id');
  const type = oneOf(raw.type, WORKFLOW_NODE_TYPES, `Step "${id}" type`);
  const label = text(raw.label, WORKFLOW_LIMITS.label, `Step "${id}" name`);
  const what = label || `Step "${id}"`;
  if (type === 'decision') {
    const settings = parseDecisionSettings(raw, what);
    const outputs = parseDecisionOutputs(raw.outputs, settings);
    return { id, label, type, ...settings, outputs };
  }
  const base: NodeBase = { id, label, outputs: parseOutputs(raw.outputs, type) };
  if (type === 'condition') return parseCondition(base, raw, what);
  if (type === 'classifier') return parseClassifier(base, raw, what);
  if (type === 'guard') return parseGuard(base, raw, what);
  if (type === 'inference') return parseInference(base, raw, what);
  if (type === 'block') {
    return { ...base, type, message: text(raw.message, WORKFLOW_LIMITS.text, `${what} message`) };
  }
  return { ...base, type };
}

/** Walks the graph from the start node; throws on unknown targets and loops. */
function reachableNodes(nodes: Map<string, WorkflowNode>, startId: string): Set<string> {
  const visited = new Set<string>();
  const onPath = new Set<string>();
  const visit = (id: string): void => {
    if (onPath.has(id)) fail('A workflow cannot loop back on itself');
    if (visited.has(id)) return;
    const node = nodes.get(id)!;
    visited.add(id);
    onPath.add(id);
    for (const [port, target] of Object.entries(node.outputs)) {
      if (target === null) continue;
      const next = nodes.get(target);
      if (!next) fail(`${node.label || node.id}: branch "${port}" points to a missing step`);
      if (next.type === 'start') fail('No branch can point back to the request step');
      visit(target);
    }
    onPath.delete(id);
  };
  visit(startId);
  return visited;
}

function parse(value: unknown): WorkflowDefinition {
  const raw = asRecord(value, 'Workflow');
  if (raw.version !== WORKFLOW_VERSION) fail('Unsupported workflow version');
  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0) fail('A workflow needs steps');
  if (raw.nodes.length > WORKFLOW_MAX_NODES) {
    fail(`A workflow can have at most ${WORKFLOW_MAX_NODES} steps`);
  }
  const nodes = new Map<string, WorkflowNode>();
  for (const entry of raw.nodes) {
    const node = parseNode(entry);
    if (nodes.has(node.id)) fail(`Two steps share the id "${node.id}"`);
    nodes.set(node.id, node);
  }
  const start = typeof raw.start === 'string' ? nodes.get(raw.start) : undefined;
  if (!start || start.type !== 'start') fail('A workflow must begin with the request step');
  const reachable = reachableNodes(nodes, start.id);
  // Steps nothing leads to are dropped rather than rejected: they cannot run.
  const kept = [...nodes.values()].filter((node) => reachable.has(node.id));
  return { version: WORKFLOW_VERSION, start: start.id, nodes: kept };
}

/**
 * Validates the shape of a workflow and returns a clean copy. A draft may
 * still be incomplete (unconnected branches, no model picked): see
 * `workflowIssues` for what blocks switching it on.
 */
export function parseWorkflowDefinition(value: unknown): WorkflowParseResult {
  try {
    return { ok: true, definition: parse(value) };
  } catch (error) {
    if (!(error instanceof WorkflowParseError)) throw error;
    return { ok: false, error: error.message };
  }
}
