import type { WorkflowOutcome, WorkflowRunResult } from 'manifest-shared';
import type { AvailableModel } from './api.js';
import { NODE_KIND_LABELS, routeModelLabel } from './workflow-display.js';
import { failureWords } from './workflow-failures.js';

/** How a run of a workflow reads in the list of recent requests, the test box and a request's details. */

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** The answer of the model was ready, and a step after it could not let it out. */
const ANSWER_ERRORS: Record<string, string> = {
  answer_check_failed: 'The answer could not be checked, so it was not sent.',
  answer_too_long: 'The answer was too long to check, so it was not sent.',
};

const STEP_FAILED_RE = /^(.*) failed \(([a-z0-9_]{1,40})\)\.$/;

/** True when the model answered and the answer was held back by a failed check. */
export function answerNotSent(result: Pick<WorkflowRunResult, 'error'>): boolean {
  return result.error !== null && result.error in ANSWER_ERRORS;
}

/** Why a run failed, in a sentence: the codes a run keeps are never shown as they are. */
export function runErrorText(error: string | null): string | null {
  if (!error) return null;
  const answer = ANSWER_ERRORS[error];
  if (answer) return answer;
  const failed = STEP_FAILED_RE.exec(error);
  return failed ? `${failed[1]} could not run: ${failureWords(failed[2]!)}.` : error;
}

export interface RunStatus {
  label: string;
  tone: 'ok' | 'error' | 'warning';
}

const RUN_STATUS: Record<WorkflowOutcome, RunStatus> = {
  model: { label: 'Passed', tone: 'ok' },
  blocked: { label: 'Blocked', tone: 'error' },
  review: { label: 'Held for review', tone: 'warning' },
  error: { label: 'Could not run', tone: 'error' },
};

/** The pill of a run, in the words and colours of the Requests log. */
export function runStatus(result: Pick<WorkflowRunResult, 'outcome' | 'error'>): RunStatus {
  if (result.outcome === 'error' && answerNotSent(result)) {
    return { label: 'Answer not sent', tone: 'error' };
  }
  return RUN_STATUS[result.outcome];
}

/** What became of an answer held for a person, or null when the run held none. */
export function reviewNote(result: Pick<WorkflowRunResult, 'outcome' | 'reviewId'>): string | null {
  if (result.outcome !== 'review') return null;
  return result.reviewId
    ? 'The answer is kept until a person lets it out or keeps it back.'
    : 'Nothing was kept for this request: the caller got the message of the step.';
}

/** The model a run ended on, in words. */
export function runModelLabel(result: WorkflowRunResult, models: AvailableModel[]): string {
  if (result.outcome === 'blocked') return 'Blocked';
  if (result.outcome === 'review') return 'Held for review';
  if (result.error) return runErrorText(result.error)!;
  return result.route ? routeModelLabel(result.route, models) : "This key's routing";
}

/** One line describing where a run ended. */
export function runSummary(result: WorkflowRunResult, models: AvailableModel[]): string {
  if (result.error) return runErrorText(result.error)!;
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
