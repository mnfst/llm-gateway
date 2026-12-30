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
 * What the report says about the saved workflows (a saved workflow runs),
 * worked out from their definitions. Every key comes from a fixed list: a trait below, a
 * service of the catalogue or a decision model the catalogue names. Nothing a
 * person typed (a question, a policy, a label, a message, an endpoint, a
 * header name) is read into the result.
 */

const OTHER = 'other';
const UNKNOWN = 'unknown';

export const WORKFLOW_TRAITS = [
  'guard_before',
  'guard_after',
  'decision_before',
  'decision_after',
  'condition',
  'condition_tag',
  'restore',
  'block',
  'guard_mask',
  'guard_redact',
  'guard_block',
  'guard_files_block',
  'guard_reads_latest',
  'decision_predicate',
  'decision_choice',
  'decision_reads_conversation',
  'own_model',
  'several_models',
  'fail_open',
] as const;
export type WorkflowTrait = (typeof WORKFLOW_TRAITS)[number];

const SERVICES: ReadonlySet<string> = new Set<string>(GUARDRAIL_PROVIDER_IDS);

/** A service id as the report names it: the catalogue's id, or `other`. */
export function serviceKey(provider: string | null | undefined): string {
  return provider && SERVICES.has(provider) ? provider : OTHER;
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
  // A step without a guardrail cannot run: an older draft, counted for its action only.
  if (!node.guardrail) return;
  seen.services.add(serviceKey(node.guardrail.provider));
  if (node.guardrail.onError === 'continue') seen.traits.add('fail_open');
  // Two settings of a step before the model: an answer is text, and is read whole.
  if (after) return;
  if (node.files === 'block') seen.traits.add('guard_files_block');
  if (node.reads === 'latest') seen.traits.add('guard_reads_latest');
}

function readDecision(
  node: Extract<WorkflowNode, { type: 'decision' }>,
  after: boolean,
  models: ReadonlyMap<string, string | null>,
  seen: Seen,
): void {
  seen.traits.add(after ? 'decision_after' : 'decision_before');
  seen.traits.add(node.kind === 'choice' ? 'decision_choice' : 'decision_predicate');
  // Before the model a question is asked about the last turn, unless the step says otherwise.
  if (!after && node.reads === 'conversation') seen.traits.add('decision_reads_conversation');
  if (!node.decision) return;
  seen.services.add(serviceKey(node.decision.provider));
  seen.models.add(decisionModelKey(node.decision.model ?? models.get(node.decision.id)));
}

/** What one workflow has, each thing once however many steps have it. */
function readWorkflow(definition: WorkflowDefinition, models: ReadonlyMap<string, string | null>) {
  const seen: Seen = { traits: new Set(), services: new Set(), models: new Set() };
  const reach = workflowReach(definition);
  let modelSteps = 0;
  let tierSteps = 0;
  for (const node of definition.nodes) {
    if (!reach.before.has(node.id) && !reach.after.has(node.id)) continue;
    const after = workflowPhaseOf(reach, node.id) === 'response';
    if (node.type === 'guard') readGuard(node, after, seen);
    else if (node.type === 'decision') readDecision(node, after, models, seen);
    else if (node.type === 'inference') {
      modelSteps += 1;
      if (node.source === 'tier') tierSteps += 1;
    } else if (node.type === 'condition' || node.type === 'restore' || node.type === 'block') {
      seen.traits.add(node.type);
      // A tag of the key: only the source of a rule is read, never the tag's name or its value.
      if (node.type === 'condition' && node.rules.some((rule) => rule.source === 'tag')) {
        seen.traits.add('condition_tag');
      }
    }
  }
  // `own_model`: a model step names a route of its own (a custom tier) instead of the
  // key's default one. A custom tier is another model, so it also counts as several.
  if (tierSteps > 0) seen.traits.add('own_model');
  if (modelSteps > 1 || tierSteps > 0) seen.traits.add('several_models');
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
 * How many of the saved workflows have each trait, call each service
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
