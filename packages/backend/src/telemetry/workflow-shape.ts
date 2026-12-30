import {
  DECISION_MODELS,
  GUARDRAIL_PROVIDERS,
  GUARDRAIL_PROVIDER_IDS,
  isDecisionProvider,
  workflowPhaseOf,
  workflowReach,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';

/**
 * What the report says about the workflows that are switched on, worked out
 * from their definitions. Every key comes from a fixed list: a trait below, a
 * service of the catalogue or a decision model the catalogue names. Nothing a
 * person typed (a question, a policy, a label, a message, an endpoint, a
 * header name) is read into the result.
 */

/** A step that uses the gateway's own patterns instead of a connected service. */
export const BUILTIN_SERVICE = 'builtin';
const OTHER = 'other';
const UNKNOWN = 'unknown';

export const WORKFLOW_TRAITS = [
  'guard_before',
  'guard_after',
  'decision_before',
  'decision_after',
  'condition',
  'restore',
  'block',
  'guard_mask',
  'guard_redact',
  'guard_block',
  'guard_service',
  'guard_patterns',
  'guard_ai',
  'decision_predicate',
  'decision_choice',
  'own_model',
  'several_models',
  'fail_open',
] as const;
export type WorkflowTrait = (typeof WORKFLOW_TRAITS)[number];

const SERVICES: ReadonlySet<string> = new Set<string>(GUARDRAIL_PROVIDER_IDS);

/** A service id as the report names it: the catalogue's id, or `other`. */
export function serviceKey(provider: string | null | undefined): string {
  if (!provider) return BUILTIN_SERVICE;
  return SERVICES.has(provider) || provider === BUILTIN_SERVICE ? provider : OTHER;
}

/** `maker/model` is not a valid key for the receiver: it becomes `maker:model`. */
const modelKey = (id: string): string => id.toLowerCase().replace(/\//g, ':');

/** The decision models the public catalogue names, and the ones its services suggest. */
const DECISION_MODEL_KEYS: ReadonlySet<string> = new Set(
  [
    ...DECISION_MODELS.map((model) => model.id),
    ...GUARDRAIL_PROVIDERS.flatMap((provider) =>
      isDecisionProvider(provider.id)
        ? provider.fields.flatMap((field) => (field.key === 'model' ? (field.options ?? []) : []))
        : [],
    ),
  ].map(modelKey),
);

/** A decision model as the report names it; one the catalogue does not list is `other`. */
export function decisionModelKey(model: string | null | undefined): string {
  const trimmed = model?.trim();
  if (!trimmed) return UNKNOWN;
  const key = modelKey(trimmed);
  return DECISION_MODEL_KEYS.has(key) ? key : OTHER;
}

export interface WorkflowShapeRow {
  definition: unknown;
}

export interface ConnectionRow {
  id: string;
  provider: string;
  model: string | null;
}

export interface WorkflowShape {
  workflows_by_trait: Record<string, number>;
  workflows_by_service: Record<string, number>;
  workflows_by_decision_model: Record<string, number>;
}

interface Seen {
  traits: Set<WorkflowTrait>;
  services: Set<string>;
  models: Set<string>;
}

function readGuard(
  node: Extract<WorkflowNode, { type: 'guard' }>,
  after: boolean,
  seen: Seen,
): void {
  seen.traits.add(after ? 'guard_after' : 'guard_before');
  if (node.action === 'mask') seen.traits.add('guard_mask');
  else if (node.action === 'redact') seen.traits.add('guard_redact');
  else if (node.action === 'block') seen.traits.add('guard_block');
  if (node.guardrail) {
    seen.traits.add('guard_service');
    seen.services.add(serviceKey(node.guardrail.provider));
    if (node.guardrail.onError === 'continue') seen.traits.add('fail_open');
    return;
  }
  seen.services.add(BUILTIN_SERVICE);
  seen.traits.add('guard_patterns');
  if (node.ai) {
    seen.traits.add('guard_ai');
    if (node.ai.onError === 'continue') seen.traits.add('fail_open');
  }
}

function readDecision(
  node: Extract<WorkflowNode, { type: 'decision' }>,
  after: boolean,
  models: ReadonlyMap<string, string | null>,
  seen: Seen,
): void {
  seen.traits.add(after ? 'decision_after' : 'decision_before');
  seen.traits.add(node.kind === 'choice' ? 'decision_choice' : 'decision_predicate');
  if (!node.decision) return;
  seen.services.add(serviceKey(node.decision.provider));
  seen.models.add(decisionModelKey(node.decision.model ?? models.get(node.decision.id)));
}

/** What one workflow has, each thing once however many steps have it. */
function readWorkflow(definition: WorkflowDefinition, models: ReadonlyMap<string, string | null>) {
  const seen: Seen = { traits: new Set(), services: new Set(), models: new Set() };
  const reach = workflowReach(definition);
  let modelSteps = 0;
  for (const node of definition.nodes) {
    if (!reach.before.has(node.id) && !reach.after.has(node.id)) continue;
    const after = workflowPhaseOf(reach, node.id) === 'response';
    if (node.type === 'guard') readGuard(node, after, seen);
    else if (node.type === 'decision') readDecision(node, after, models, seen);
    else if (node.type === 'inference') {
      modelSteps += 1;
      if (node.source === 'model') seen.traits.add('own_model');
    } else if (node.type === 'condition' || node.type === 'restore' || node.type === 'block') {
      seen.traits.add(node.type);
    }
  }
  if (modelSteps > 1) seen.traits.add('several_models');
  return seen;
}

function isDefinition(value: unknown): value is WorkflowDefinition {
  const nodes = (value as WorkflowDefinition | null)?.nodes;
  return Array.isArray(nodes) && nodes.every((node) => node && typeof node.outputs === 'object');
}

const bump = (counts: Record<string, number>, keys: Iterable<string>): void => {
  for (const key of keys) counts[key] = (counts[key] ?? 0) + 1;
};

/**
 * How many of the switched-on workflows have each trait, call each service
 * and ask each decision model. A definition that cannot be read is skipped.
 */
export function shapeWorkflows(
  rows: readonly WorkflowShapeRow[],
  connections: readonly ConnectionRow[],
): WorkflowShape {
  const models = new Map(connections.map((c) => [c.id, c.model]));
  const shape: WorkflowShape = {
    workflows_by_trait: {},
    workflows_by_service: {},
    workflows_by_decision_model: {},
  };
  for (const row of rows) {
    if (!isDefinition(row.definition)) continue;
    let seen: Seen;
    try {
      seen = readWorkflow(row.definition, models);
    } catch {
      continue;
    }
    bump(shape.workflows_by_trait, seen.traits);
    bump(shape.workflows_by_service, seen.services);
    bump(shape.workflows_by_decision_model, seen.models);
  }
  return shape;
}

/** Connections by service, under the catalogue's ids. */
export function connectionsByService(
  connections: readonly ConnectionRow[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  bump(
    counts,
    connections.map((connection) =>
      SERVICES.has(connection.provider) ? connection.provider : OTHER,
    ),
  );
  return counts;
}

const FAILURE_CLASSES: Array<[RegExp, string]> = [
  [/^timeout$/, 'timeout'],
  [/^http_4\d\d$/, 'http_4xx'],
  [/^http_5\d\d$/, 'http_5xx'],
];

/** The class of a step failure: the trace keeps a short token, the report a shorter list. */
export function failureClass(reason: string): string {
  return FAILURE_CLASSES.find(([pattern]) => pattern.test(reason))?.[1] ?? 'error';
}
