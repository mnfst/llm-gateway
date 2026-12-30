import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DECISION_UNSURE,
  findWorkflowNode,
  workflowPorts,
  type ModelRoute,
  type WorkflowConditionNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowTraceStep,
} from 'manifest-shared';
import type { AvailableModel } from './api.js';
import { stripCustomPrefix } from './routing-utils.js';
import {
  ANSWER_DECISION_HINT,
  decisionOutcome,
  decisionSummary,
} from './workflow-decision-display.js';
import { failureWords } from './workflow-failures.js';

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
  condition: 'Take one branch or the other, based on what the request carries.',
  guard: 'Check the request with a guardrail, then mask, redact or block what it finds.',
  decision: 'Ask a decision model a question about the request, and branch on its answer.',
  inference: 'The model that answers the request.',
  restore: 'Put the masked values back in the answer.',
  block: 'Stop the request and answer with a message.',
};

const OPERATOR_WORDS: Record<WorkflowConditionNode['operator'], string> = {
  equals: '=',
  contains: 'contains',
  exists: 'is set',
};

export function conditionSummary(node: WorkflowConditionNode): string {
  if (node.key === '') return 'Not set up yet';
  const left = node.source === 'metadata' ? node.key : `${node.source} ${node.key}`;
  if (node.operator === 'exists') return `${left} ${OPERATOR_WORDS.exists}`;
  return `${left} ${OPERATOR_WORDS[node.operator]} ${node.value || '…'}`;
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
  if (!canAdd)
    return several ? `Change the "${at.port}" branch of ${name}` : `Change what follows ${name}`;
  return several ? `Add a step on the "${at.port}" branch of ${name}` : `Add a step after ${name}`;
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

function sameProvider(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Display name of the model a route points to, falling back to its id. */
export function routeModelLabel(route: ModelRoute | null, models: AvailableModel[]): string {
  if (!route) return 'Choose a model';
  const exact = models.find(
    (m) => m.model_name === route.model && sameProvider(m.provider, route.provider),
  );
  const match = exact ?? models.find((m) => m.model_name === route.model);
  return match?.display_name || stripCustomPrefix(route.model);
}

/**
 * Second line of a step on the canvas. `gone` is true for a step whose
 * guardrail or decision model is no longer among the account's connections.
 */
export function nodeSummary(node: WorkflowNode, models: AvailableModel[], gone = false): string {
  if (gone) return CONNECTION_GONE;
  if (node.type === 'start') return 'Every request';
  if (node.type === 'condition') return conditionSummary(node);
  if (node.type === 'guard') return guardSummary(node);
  if (node.type === 'decision') return decisionSummary(node);
  if (node.type === 'restore') return 'Masked values go back in';
  if (node.type === 'block') return 'Answer with a message';
  if (node.type === 'inference' && node.source === 'routing') return "This key's routing";
  return routeModelLabel(node.route, models);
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
 */
export function stepOutcome(
  step: WorkflowTraceStep | undefined,
  steps?: readonly WorkflowTraceStep[],
): string | null {
  if (!step) return null;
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
