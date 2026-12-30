import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DECISION_UNSURE,
  findWorkflowNode,
  workflowPorts,
  type WorkflowConditionNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowInferenceNode,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowTraceStep,
} from 'manifest-shared';
import { conditionRuleSummary, portLabel } from './workflow-branches.js';
import {
  ANSWER_DECISION_HINT,
  decisionOutcome,
  decisionSummary,
} from './workflow-decision-display.js';
import { failureWords } from './workflow-failures.js';
import {
  NO_MODEL,
  ROUTE_GONE,
  fallbackCount,
  routeModelLabel,
  routeOfStep,
  type KeyRoute,
  type RouteCatalog,
} from './workflow-route-view.js';
import { NO_RUN_NAMES, runBranchName, type RunNames } from './workflow-run-names.js';

/** A step reads the answer of the model: it is collected first, then sent in one go. */
export const ANSWER_IN_ONE_PIECE = 'sent in one piece once checked';

export const NODE_KIND_LABELS: Record<WorkflowNodeType, string> = {
  start: 'Request',
  condition: 'If',
  guard: 'Guardrail',
  decision: 'Decision',
  inference: 'Model',
  restore: 'Restore data',
  block: 'Block',
};

export const NODE_KIND_HINTS: Record<WorkflowNodeType, string> = {
  start: 'Every request sent to this key starts here.',
  condition: 'Send the request down the first branch that matches what it carries.',
  guard: 'Check the request with a guardrail, then mask, redact or block what it finds.',
  decision: 'Ask a decision model a question about the request, and branch on its answer.',
  inference: 'The route that answers the request: a model and its fallbacks.',
  restore: 'Put the masked values back in the answer.',
  block: 'Stop the request and answer with a message.',
};

/** Second line of an If step: what its only branch checks, or how many branches it has. */
export function conditionSummary(node: WorkflowConditionNode): string {
  const [first] = node.rules;
  if (!first) return 'No branch yet';
  if (node.rules.length === 1) return conditionRuleSummary(first);
  return `${node.rules.length} branches, the first match wins`;
}

/** What a step whose guardrail or decision model was removed from the account says. */
export const CONNECTION_GONE = 'No longer connected';

/** The name of a step: the one it was given, else its kind. */
export function nodeLabel(node: Pick<WorkflowNode, 'label' | 'type'>): string {
  return node.label || NODE_KIND_LABELS[node.type];
}

/**
 * What the "+" of a branch says to a screen reader: which step it follows, and
 * which of its branches when it has several. `canAdd` is false on a branch
 * that can only be sent elsewhere (the workflow is full).
 */
export function branchActionLabel(
  definition: WorkflowDefinition,
  at: { nodeId: string; port: string },
  canAdd = true,
): string {
  const node = findWorkflowNode(definition, at.nodeId);
  if (!node) return 'Add a step here';
  const name = nodeLabel(node);
  const several = workflowPorts(node).length > 1;
  const branch = portLabel(node, at.port);
  if (!canAdd)
    return several ? `Change the "${branch}" branch of ${name}` : `Change what follows ${name}`;
  return several ? `Add a step on the "${branch}" branch of ${name}` : `Add a step after ${name}`;
}

/** What a Guardrail step does, in a few words: "Presidio · masks what it finds". */
export function guardSummary(node: WorkflowGuardNode): string {
  if (node.guardrail) {
    const provider = GUARDRAIL_PROVIDER_BY_ID[node.guardrail.provider];
    const verb = { mask: 'masks', redact: 'redacts', block: 'blocks' }[node.action];
    return `${provider.name} · ${verb} what it ${provider.returns === 'entities' ? 'finds' : 'flags'}`;
  }
  return 'Choose a guardrail';
}

/** What a Model step says while it has no route: none chosen, or one that was deleted. */
function missingRoute(node: WorkflowInferenceNode): string {
  return node.tier ? ROUTE_GONE : 'Choose a route';
}

/** The model a Model step answers with, in words: its name, or why it has none. */
export function modelStepSummary(node: WorkflowInferenceNode, catalog: RouteCatalog): string {
  const route = routeOfStep(node, catalog.routes);
  if (!route) return missingRoute(node);
  return route.primary ? routeModelLabel(route.primary, catalog.models) : NO_MODEL;
}

/** The name of a Model step: the name of its route, which is what tells two of them apart. */
export function modelStepTitle(node: WorkflowInferenceNode, catalog: RouteCatalog): string {
  return routeOfStep(node, catalog.routes)?.name ?? nodeLabel(node);
}

/** What happens while a route has no model: a custom route hands over to the default one. */
function noModelNote(route: KeyRoute): string {
  return route.id === null
    ? 'Requests that name a model still work'
    : 'Uses the default route until then';
}

/**
 * Third line of a Model step: its fallbacks and how the answer leaves.
 * `checked` is true when a step reads the answer before it is sent.
 */
export function modelStepNote(
  node: WorkflowInferenceNode,
  catalog: RouteCatalog,
  checked: boolean,
): string {
  const route = routeOfStep(node, catalog.routes);
  if (!route) return '';
  if (!route.primary) return noModelNote(route);
  const parts = [fallbackCount(route) ?? 'No fallback'];
  if (checked) parts.push(ANSWER_IN_ONE_PIECE);
  return parts.join(' · ');
}

/** The name of a step on the canvas: a Model step goes by its route. */
export function stepTitle(node: WorkflowNode, catalog: RouteCatalog): string {
  return node.type === 'inference' ? modelStepTitle(node, catalog) : nodeLabel(node);
}

/**
 * Second line of a step on the canvas. `gone` is true for a step whose
 * guardrail or decision model is no longer among the account's connections.
 */
export function nodeSummary(node: WorkflowNode, catalog: RouteCatalog, gone = false): string {
  if (gone) return CONNECTION_GONE;
  if (node.type === 'start') return 'Every request';
  if (node.type === 'condition') return conditionSummary(node);
  if (node.type === 'guard') return guardSummary(node);
  if (node.type === 'decision') return decisionSummary(node);
  if (node.type === 'restore') return 'Masked values go back in';
  if (node.type === 'block') return 'Answer with a message';
  return modelStepSummary(node, catalog);
}

const GUARD_RESULT_WORDS: Record<string, string> = { mask: 'masked', redact: 'redacted' };

/** What a guardrail was not shown: it reads text only. */
function unreadFiles(step: WorkflowTraceStep): string | null {
  const { files } = step.detail;
  if (typeof files !== 'number' || files <= 0) return null;
  return files === 1 ? '1 file or image not read' : `${files} files or images not read`;
}

/** A step that called a connected guardrail: its verdict, or why it could not answer. */
function guardVerdict(step: WorkflowTraceStep): string {
  const { flagged, categories, blocked, failed, found, action } = step.detail;
  if (typeof failed === 'string') {
    return `${failureWords(failed)} → ${blocked === true ? 'blocked' : 'let through'}`;
  }
  if (flagged !== true) return 'nothing flagged';
  const what = typeof categories === 'string' && categories !== '' ? categories : 'flagged';
  if (blocked === true) return `${what} → blocked`;
  const count = typeof found === 'number' ? found : 0;
  return `${count} ${GUARD_RESULT_WORDS[String(action)] ?? 'found'}`;
}

function connectedGuardOutcome(step: WorkflowTraceStep): string {
  const unread = unreadFiles(step);
  const { flagged, failed, blocked } = step.detail;
  // Stopped before the guardrail was asked: it has no verdict to show.
  if (unread && blocked === true && flagged === undefined && failed === undefined) {
    return 'Stopped: carries a file or an image';
  }
  return unread ? `${guardVerdict(step)} · ${unread}` : guardVerdict(step);
}

function guardOutcome(step: WorkflowTraceStep): string {
  if (typeof step.detail.guardrail === 'string') return connectedGuardOutcome(step);
  // A step that could not call a guardrail at all.
  return step.detail.blocked === true ? 'not checked → blocked' : 'not checked';
}

/**
 * Short outcome shown on a step after a run, e.g. "Yes · 97%" or "3 masked".
 * `steps` is the run the step belongs to: it tells a refusal from a review.
 * `names` gives the branch an If step took the name it has today.
 */
export function stepOutcome(
  step: WorkflowTraceStep | undefined,
  steps?: readonly WorkflowTraceStep[],
  names: RunNames = NO_RUN_NAMES,
): string | null {
  if (!step) return null;
  if (step.type === 'condition') return runBranchName(step, names);
  if (step.type === 'guard') return guardOutcome(step);
  if (step.type === 'decision') return decisionOutcome(step);
  if (step.type === 'block') return stepHeld(step, steps) ? 'held for review' : 'blocked';
  if (step.type === 'restore') {
    const restored = typeof step.detail.restored === 'number' ? step.detail.restored : 0;
    return `${restored} restored`;
  }
  // A kind of step this version does not have (a run kept from another one): the branch it took.
  return step.type in NODE_KIND_LABELS ? null : step.output;
}

export function stepFailed(step: WorkflowTraceStep | undefined): boolean {
  return typeof step?.detail.failed === 'string';
}

/**
 * True when the step held the request, or its answer, until a person has
 * looked: a Decision step after the model that could not tell, or a Block step
 * reached through the "unsure" branch of a Decision step.
 */
export function stepHeld(
  step: WorkflowTraceStep | undefined,
  steps: readonly WorkflowTraceStep[] = [],
): boolean {
  if (!step) return false;
  if (step.detail.review === true) return true;
  const before = steps[steps.indexOf(step) - 1];
  return (
    step.type === 'block' &&
    before?.type === 'decision' &&
    before.output === WORKFLOW_DECISION_UNSURE
  );
}

/** True when the step refused the request. */
export function stepBlocked(
  step: WorkflowTraceStep | undefined,
  steps?: readonly WorkflowTraceStep[],
): boolean {
  if (stepHeld(step, steps)) return false;
  return step?.type === 'block' || step?.detail.blocked === true;
}

/** True when the step needs a second look: it failed, or it holds something for review. */
export function stepWarned(
  step: WorkflowTraceStep | undefined,
  steps?: readonly WorkflowTraceStep[],
): boolean {
  return stepFailed(step) || stepHeld(step, steps);
}

/** What a guardrail placed after the model does. */
export const ANSWER_GUARD_HINT =
  'Check the answer with a guardrail, and hold it back when it is flagged.';

/** What a step is for, where it sits: a guardrail and a decision read the answer after the model. */
export function nodeKindHint(type: WorkflowNodeType, onAnswer: boolean): string {
  if (onAnswer && type === 'guard') return ANSWER_GUARD_HINT;
  if (onAnswer && type === 'decision') return ANSWER_DECISION_HINT;
  return NODE_KIND_HINTS[type];
}
