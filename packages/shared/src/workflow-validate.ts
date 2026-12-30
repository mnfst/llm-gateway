import { GUARDRAIL_CHECK_PROVIDER_IDS } from './guardrails';
import {
  WORKFLOW_CONDITION_ELSE,
  WORKFLOW_CONDITION_MAX_RULES,
  WORKFLOW_CONDITION_OPERATORS,
  WORKFLOW_CONDITION_SOURCES,
  WORKFLOW_GUARD_ACTIONS,
  WORKFLOW_GUARD_FAILURE_MODES,
  WORKFLOW_GUARD_FILE_MODES,
  WORKFLOW_MAX_NODES,
  WORKFLOW_MODEL_SOURCES,
  WORKFLOW_NODE_TYPES,
  WORKFLOW_PORTS,
  WORKFLOW_VERSION,
  type WorkflowConditionRule,
  type WorkflowConditionSource,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowNodeType,
} from './workflow';
import { RESERVED_TAG_NAMES, TAG_NAME_PATTERN } from './tags';
import { WORKFLOW_READS } from './workflow-decision';
import { parseDecisionOutputs, parseDecisionSettings } from './workflow-validate-decision';
import {
  WORKFLOW_LIMITS,
  WorkflowParseError,
  asRecord,
  clampNumber,
  fail,
  oneOf,
  text,
} from './workflow-validate-helpers';

export { WORKFLOW_LIMITS } from './workflow-validate-helpers';

const NODE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const RULE_ID_RE = /^[a-z0-9_-]{1,24}$/;
export const WORKFLOW_METADATA_KEY_RE = /^[a-z0-9_-]{1,32}$/;
export const WORKFLOW_HEADER_KEY_RE = /^[a-z0-9-]{1,64}$/;
/** Visible ASCII only: metadata values also travel as HTTP header values. */
export const WORKFLOW_METADATA_VALUE_RE = /^[\x20-\x7E]{1,128}$/;

export type WorkflowParseResult =
  { ok: true; definition: WorkflowDefinition } | { ok: false; error: string };

type NodeOf<T extends WorkflowNodeType> = Extract<WorkflowNode, { type: T }>;
type NodeBase = Pick<WorkflowNode, 'id' | 'label' | 'outputs'>;
type RawNode = Record<string, unknown>;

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

/** Whether `key` is a name the source can carry. */
function isConditionKey(source: WorkflowConditionSource, key: string): boolean {
  switch (source) {
    case 'metadata':
      return WORKFLOW_METADATA_KEY_RE.test(key);
    case 'header':
      return WORKFLOW_HEADER_KEY_RE.test(key);
    case 'tag':
      return TAG_NAME_PATTERN.test(key) && !(RESERVED_TAG_NAMES as readonly string[]).includes(key);
  }
}

function parseConditionKey(raw: unknown, source: WorkflowConditionSource, what: string): string {
  const key = text(raw, 64, `${what} key`).toLowerCase();
  if (key === '') return key;
  if (!isConditionKey(source, key)) fail(`${what}: "${key}" is not a valid ${source} name`);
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

function parseRule(value: unknown, what: string, taken: Set<string>): WorkflowConditionRule {
  const raw = asRecord(value, `Each branch of ${what}`);
  const id = typeof raw.id === 'string' ? raw.id : '';
  // `outputs.__proto__ = target` sets no key, so such a branch would lead nowhere.
  if (!RULE_ID_RE.test(id) || id === WORKFLOW_CONDITION_ELSE || id === '__proto__') {
    fail(`${what}: each branch needs a valid id`);
  }
  if (taken.has(id)) fail(`${what}: two branches share the id "${id}"`);
  taken.add(id);
  const source = oneOf(raw.source, WORKFLOW_CONDITION_SOURCES, `${what} source`);
  return {
    id,
    label: text(raw.label, WORKFLOW_LIMITS.label, `${what} branch name`),
    source,
    key: parseConditionKey(raw.key, source, what),
    operator: oneOf(raw.operator, WORKFLOW_CONDITION_OPERATORS, `${what} operator`),
    value: text(raw.value, WORKFLOW_LIMITS.value, `${what} value`),
  };
}

/** The branches of an If step: only the ones its rules give, then "otherwise". */
function parseCondition(
  base: Pick<NodeBase, 'id' | 'label'>,
  raw: RawNode,
  what: string,
): NodeOf<'condition'> {
  const list = Array.isArray(raw.rules) ? raw.rules : [];
  if (list.length > WORKFLOW_CONDITION_MAX_RULES) {
    fail(`${what} has more than ${WORKFLOW_CONDITION_MAX_RULES} branches`);
  }
  const taken = new Set<string>();
  const rules = list.map((rule) => parseRule(rule, what, taken));
  const targets = raw.outputs && typeof raw.outputs === 'object' ? (raw.outputs as RawNode) : {};
  const outputs: Record<string, string | null> = {};
  for (const port of [...taken, WORKFLOW_CONDITION_ELSE]) {
    const target = Object.hasOwn(targets, port) ? targets[port] : null;
    outputs[port] = typeof target === 'string' && target !== '' ? target : null;
  }
  return { ...base, type: 'condition', rules, outputs };
}

function parseGuardrailRef(value: unknown, what: string): NodeOf<'guard'>['guardrail'] {
  if (value === undefined || value === null) return null;
  const raw = asRecord(value, `${what} guardrail`);
  const { serviceTimeoutMin, serviceTimeoutMax, serviceTimeoutDefault } = WORKFLOW_LIMITS;
  const id = text(raw.id, WORKFLOW_LIMITS.value, `${what} guardrail`);
  if (id === '') fail(`${what} guardrail is missing`);
  return {
    id,
    provider: oneOf(raw.provider, GUARDRAIL_CHECK_PROVIDER_IDS, `${what} guardrail provider`),
    timeoutMs: Math.round(
      clampNumber(raw.timeoutMs, serviceTimeoutMin, serviceTimeoutMax, serviceTimeoutDefault),
    ),
    onError: oneOf(raw.onError, WORKFLOW_GUARD_FAILURE_MODES, `${what} failure mode`),
  };
}

/** Fields of an older draft (the gateway's own patterns) are dropped: only a connected guardrail checks. */
function parseGuard(base: NodeBase, raw: RawNode, what: string): NodeOf<'guard'> {
  const action = oneOf(raw.action, WORKFLOW_GUARD_ACTIONS, `${what} action`);
  const reads =
    raw.reads === undefined ? 'conversation' : oneOf(raw.reads, WORKFLOW_READS, `${what} scope`);
  return {
    ...base,
    type: 'guard',
    guardrail: parseGuardrailRef(raw.guardrail, what),
    action,
    // A value of an earlier turn must not leave because only the last one was read.
    reads: action === 'block' ? reads : 'conversation',
    files:
      raw.files === undefined
        ? 'pass'
        : oneOf(raw.files, WORKFLOW_GUARD_FILE_MODES, `${what} files`),
    message: text(raw.message, WORKFLOW_LIMITS.text, `${what} message`),
  };
}

function parseInference(base: NodeBase, raw: RawNode, what: string): NodeOf<'inference'> {
  const source =
    raw.source === undefined
      ? 'routing'
      : oneOf(raw.source, WORKFLOW_MODEL_SOURCES, `${what} route`);
  const tier = source === 'tier' ? text(raw.tier, WORKFLOW_LIMITS.value, `${what} route`) : '';
  return {
    ...base,
    type: 'inference',
    source,
    tier: tier === '' ? null : tier,
    metadata: parseMetadata(raw.metadata, what),
  };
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
  if (type === 'condition') return parseCondition({ id, label }, raw, what);
  const base: NodeBase = { id, label, outputs: parseOutputs(raw.outputs, type) };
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
 * still be incomplete (unconnected branches, no guardrail picked): see
 * `workflowIssues` for what keeps it from being saved.
 */
export function parseWorkflowDefinition(value: unknown): WorkflowParseResult {
  try {
    return { ok: true, definition: parse(value) };
  } catch (error) {
    if (!(error instanceof WorkflowParseError)) throw error;
    return { ok: false, error: error.message };
  }
}
