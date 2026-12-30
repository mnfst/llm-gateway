import { restoreText, type WorkflowGuardNode } from 'manifest-shared';
import { addUsage, traceStep, type WorkflowWalk } from './workflow-engine';
import { runDecisionOnAnswer } from './workflow-decision';
import {
  GUARDRAIL_UNREACHABLE_MESSAGE,
  runGuardOnAnswer,
  type ConnectedGuardNode,
} from './workflow-guardrail';
import { failureReason, type StepOutcome, type WorkflowDeps } from './workflow-steps';

/** The calls the steps placed after the model make. */
export type AnswerDeps = Pick<WorkflowDeps, 'check' | 'decide'>;

/** True when a guardrail or a decision model has to read the answer before the caller gets it. */
export function answerIsChecked(walk: WorkflowWalk): boolean {
  return (
    walk.result.outcome === 'model' &&
    walk.after.some((node) => node.type === 'guard' || node.type === 'decision')
  );
}

/** A Guardrail step without a guardrail cannot check anything: it fails, and the answer is held. */
function guardOnAnswer(
  node: WorkflowGuardNode,
  answer: { text: string; userText: string },
  check: AnswerDeps['check'],
): Promise<StepOutcome> {
  if (!node.guardrail) return Promise.reject(new Error('no_guardrail'));
  return runGuardOnAnswer(node as ConnectedGuardNode, answer, check);
}

/**
 * Runs the guardrails and decisions placed after the model on its answer, in
 * order. A Restore step before one of them gives it the answer with its
 * values back. Returns the message to send instead when a step stops the
 * answer or holds it for a review. Never throws: a guardrail that fails
 * follows its own "stop or let through", a decision that fails holds the answer.
 */
export async function checkAnswer(
  walk: WorkflowWalk,
  answerText: string,
  deps: AnswerDeps,
): Promise<string | null> {
  const steps = (walk.answerSteps ??= new Map());
  let text = answerText;
  for (const node of walk.after) {
    if (node.type === 'restore') text = restoreText(text, walk.vault).text;
    if (node.type !== 'guard' && node.type !== 'decision') continue;
    const startedAt = Date.now();
    const answer = { text, userText: walk.userText ?? '' };
    const ran =
      node.type === 'guard'
        ? guardOnAnswer(node, answer, deps.check)
        : runDecisionOnAnswer(node, answer, deps.decide);
    const outcome = await ran.catch((error): StepOutcome => ({
      output: null,
      blocked: GUARDRAIL_UNREACHABLE_MESSAGE,
      detail: { failed: failureReason(error), blocked: true },
    }));
    steps.set(node.id, traceStep(node, 'response', outcome, startedAt));
    addUsage(walk.result.usage, outcome.usage);
    if (outcome.blocked !== undefined) {
      walk.result.outcome = outcome.review ? 'review' : 'blocked';
      walk.result.blocked = { nodeId: node.id, message: outcome.blocked };
      return outcome.blocked;
    }
  }
  return null;
}

/**
 * Adds the steps that ran on the answer to the trace, once the answer is out.
 * `restored` is how many placeholders were turned back into their value. The
 * time of a check on the answer counts in the time spent in steps; putting
 * values back takes none worth showing.
 */
export function completeWorkflow(walk: WorkflowWalk, restored: number): void {
  let restores = false;
  for (const node of walk.after) {
    // Nothing runs behind the guardrail that held the answer back.
    if (walk.result.steps.some((step) => step.nodeId === walk.result.blocked?.nodeId)) break;
    if (node.type !== 'restore') {
      const checked = walk.answerSteps?.get(node.id);
      if (checked) {
        walk.result.steps.push(checked);
        walk.result.durationMs += checked.durationMs;
      }
      continue;
    }
    restores = true;
    walk.result.steps.push({
      nodeId: node.id,
      type: node.type,
      label: node.label,
      phase: 'response',
      output: 'next',
      durationMs: 0,
      detail: { restored },
    });
  }
  if (restores) walk.result.restored = restored;
}
