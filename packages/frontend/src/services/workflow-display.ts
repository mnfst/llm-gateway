import {
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DECISION_UNSURE,
  type ModelRoute,
  type WorkflowConditionNode,
  type WorkflowDetectorId,
  type WorkflowGuardNode,
  type WorkflowNode,
  type WorkflowNodeType,
  type WorkflowRunResult,
  type WorkflowTraceStep,
} from 'manifest-shared';
import type { AvailableModel } from './api.js';
import { stripCustomPrefix } from './routing-utils.js';
import {
  ANSWER_DECISION_HINT,
  decisionOutcome,
  decisionSummary,
} from './workflow-decision-display.js';

export const NODE_KIND_LABELS: Record<WorkflowNodeType, string> = {
  start: 'Request',
  condition: 'If',
  classifier: 'AI check',
  guard: 'Guardrail',
  decision: 'Decision',
  inference: 'Model',
  restore: 'Restore',
  block: 'Block',
};

export const NODE_KIND_HINTS: Record<WorkflowNodeType, string> = {
  start: 'Every request sent to this key starts here.',
  condition: 'Take one branch or the other, based on what the request carries.',
  classifier: 'Ask a model yes/no questions about the last user message.',
  guard: 'Check the request with a guardrail, then mask, remove or stop what it finds.',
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

const GUARD_ACTION_WORDS: Record<WorkflowGuardNode['action'], string> = {
  mask: 'Mask',
  redact: 'Remove',
  block: 'Block on',
};

/** A detector in one word, for the line under a step's name. */
const DETECTOR_WORDS: Record<WorkflowDetectorId, string> = {
  email: 'emails',
  phone: 'phones',
  credit_card: 'cards',
  iban: 'IBANs',
  ssn: 'SSNs',
  ip_address: 'IPs',
  secret: 'secrets',
};

export function conditionSummary(node: WorkflowConditionNode): string {
  if (node.key === '') return 'Not set up yet';
  const left = node.source === 'header' ? `header ${node.key}` : node.key;
  if (node.operator === 'exists') return `${left} ${OPERATOR_WORDS.exists}`;
  return `${left} ${OPERATOR_WORDS[node.operator]} ${node.value || '…'}`;
}

/** What a guardrail looks for, in a few words: "Mask email, phone +2". */
export function guardSummary(node: WorkflowGuardNode): string {
  if (node.guardrail) {
    const provider = GUARDRAIL_PROVIDER_BY_ID[node.guardrail.provider];
    const verb = { mask: 'masks', redact: 'removes', block: 'blocks' }[node.action];
    return `${provider.name} · ${verb} what it ${provider.returns === 'entities' ? 'finds' : 'flags'}`;
  }
  const names = node.detectors.map((id) => DETECTOR_WORDS[id]);
  if (node.terms.length > 0) names.push(`${node.terms.length} listed`);
  if (node.ai && node.ai.kinds.length > 0) names.push('names (AI)');
  if (names.length === 0) return 'Nothing to look for yet';
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` +${names.length - 3}` : '';
  return `${GUARD_ACTION_WORDS[node.action]} ${shown}${more}`;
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

/** Second line of a step on the canvas. */
export function nodeSummary(node: WorkflowNode, models: AvailableModel[]): string {
  if (node.type === 'start') return 'Every request';
  if (node.type === 'condition') return conditionSummary(node);
  if (node.type === 'guard') return guardSummary(node);
  if (node.type === 'decision') return decisionSummary(node);
  if (node.type === 'restore') return 'Masked values go back in';
  if (node.type === 'block') return 'Answer with a message';
  if (node.type === 'inference' && node.source === 'routing') return "This key's routing";
  return routeModelLabel(node.route, models);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

const GUARD_RESULT_WORDS: Record<string, string> = { mask: 'masked', redact: 'removed' };

/** A step that called a connected guardrail: its verdict, or why it could not answer. */
function connectedGuardOutcome(step: WorkflowTraceStep): string {
  const { flagged, categories, blocked, failed, found, action } = step.detail;
  if (typeof failed === 'string') {
    return `${failed.replace(/_/g, ' ')} → ${blocked === true ? 'blocked' : 'let through'}`;
  }
  if (flagged !== true) return 'nothing flagged';
  const what = typeof categories === 'string' && categories !== '' ? categories : 'flagged';
  if (blocked === true) return `${what} → blocked`;
  const count = typeof found === 'number' ? found : 0;
  return `${count} ${GUARD_RESULT_WORDS[String(action)] ?? 'found'}`;
}

function guardOutcome(step: WorkflowTraceStep): string {
  if (typeof step.detail.guardrail === 'string') return connectedGuardOutcome(step);
  const { found, action, blocked, failed } = step.detail;
  const count = typeof found === 'number' ? found : 0;
  if (blocked === true)
    return count > 0 ? `${plural(count, 'value')} → blocked` : 'not checked → blocked';
  const note = typeof failed === 'string' ? ' (AI detection failed)' : '';
  if (count === 0) return `nothing found${note}`;
  return `${count} ${GUARD_RESULT_WORDS[String(action)] ?? 'found'}${note}`;
}

/**
 * Short outcome shown on a step after a run, e.g. "0.93 → yes" or "3 masked".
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
  if (step.type !== 'classifier') return null;
  const { failed, skipped, score } = step.detail;
  if (typeof failed === 'string') return `${failed.replace(/_/g, ' ')} → ${step.output}`;
  if (typeof skipped === 'string') return `skipped → ${step.output}`;
  if (typeof score === 'number') return `${score.toFixed(2)} → ${step.output}`;
  return step.output;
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

/** The model a run ended on, in words. */
export function runModelLabel(result: WorkflowRunResult, models: AvailableModel[]): string {
  if (result.outcome === 'blocked') return 'Blocked';
  if (result.outcome === 'review') return 'Held for review';
  if (result.error) return result.error;
  return result.route ? routeModelLabel(result.route, models) : "Key's routing";
}

/** One line describing where a run ended. */
export function runSummary(result: WorkflowRunResult, models: AvailableModel[]): string {
  if (result.error) return result.error;
  if (result.outcome === 'blocked' || result.outcome === 'review') {
    const step = result.steps.find((s) => s.nodeId === result.blocked?.nodeId);
    const what = result.outcome === 'review' ? 'Held for review' : 'Blocked';
    return `${what} by ${step?.label || 'a step'}`;
  }
  const model = result.steps.find((s) => s.nodeId === result.inferenceNodeId);
  return `${model?.label || NODE_KIND_LABELS.inference} · ${runModelLabel(result, models)}`;
}

/** What the steps' own model calls cost, e.g. "$0.00012"; null when they made none. */
export function stepsCost(result: WorkflowRunResult): string | null {
  const { calls, costUsd } = result.usage;
  if (calls === 0) return null;
  if (costUsd === null) return `${plural(calls, 'call')}`;
  return costUsd < 0.01 ? `$${costUsd.toFixed(5)}` : `$${costUsd.toFixed(2)}`;
}

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** When a request ran: the time for today, the day and time otherwise. */
export function formatRunTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('en-GB', { hour12: false });
  if (date.toDateString() === now.toDateString()) return time;
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${day}, ${time.slice(0, 5)}`;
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
