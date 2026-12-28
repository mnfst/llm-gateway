import { restoreText } from 'manifest-shared';
import { traceStep, type WorkflowWalk } from './workflow-engine';
import { GUARDRAIL_UNREACHABLE_MESSAGE, runGuardOnAnswer } from './workflow-guardrail';
import { failureReason, type StepOutcome, type WorkflowGuardrailCheck } from './workflow-steps';

/** True when a guardrail has to read the answer before the caller gets it. */
export function answerIsChecked(walk: WorkflowWalk): boolean {
  return walk.result.outcome === 'model' && walk.after.some((node) => node.type === 'guard');
}

/**
 * Runs the guardrails placed after the model on its answer, in order. A
 * Restore step before a guardrail gives it the answer with its values back.
 * Returns the message to send instead when a guardrail stops the answer.
 * Never throws: a guardrail that fails follows its own "stop or let through".
 */
export async function checkAnswer(
  walk: WorkflowWalk,
  answerText: string,
  check: WorkflowGuardrailCheck,
): Promise<string | null> {
  const steps = (walk.answerSteps ??= new Map());
  let text = answerText;
  for (const node of walk.after) {
    if (node.type === 'restore') text = restoreText(text, walk.vault).text;
    if (node.type !== 'guard') continue;
    const startedAt = Date.now();
    const answer = { text, userText: walk.userText ?? '' };
    const outcome = await runGuardOnAnswer(node, answer, check).catch((error): StepOutcome => ({
      output: null,
      blocked: GUARDRAIL_UNREACHABLE_MESSAGE,
      detail: { failed: failureReason(error), blocked: true },
    }));
    steps.set(node.id, traceStep(node, 'response', outcome, startedAt));
    if (outcome.blocked !== undefined) {
      walk.result.outcome = 'blocked';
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
