import {
  WORKFLOW_DECISION_UNSURE,
  decisionOutput,
  decisionQuestion,
  type DecisionAnswer,
  type WorkflowDecisionNode,
  type WorkflowTraceDetail,
} from 'manifest-shared';
import { latestTexts, type RequestText } from './workflow-body-text';
import type { WorkflowAnswer } from './workflow-guardrail';
import { WORKFLOW_CONTEXT_MAX_CHARS, WORKFLOW_DECISION_MAX_CHARS } from './workflow-request';
import {
  failureReason,
  withTimeout,
  type StepOutcome,
  type StepUsage,
  type WorkflowDecide,
  type WorkflowInput,
} from './workflow-steps';

/** Sent in place of an answer a decision model said yes to, when the step has no message. */
export const DECISION_BLOCKED_MESSAGE = 'This answer was held back by a decision model.';
/** Sent in place of an answer the decision model could not settle, while a person looks. */
export const DECISION_REVIEW_MESSAGE = 'This answer is waiting for a review by a person.';

interface Turn {
  role: string;
  text: string;
}

/** The texts as one turn per message, in order. The system prompt is the first one. */
function turns(texts: readonly RequestText[]): Turn[] {
  const byMessage = new Map<number, Turn>();
  for (const { role, message, text } of texts) {
    if (text.trim() === '') continue;
    const turn = byMessage.get(message);
    if (turn) turn.text += `\n${text}`;
    else byMessage.set(message, { role, text });
  }
  return [...byMessage.values()];
}

/**
 * What a Decision step reads of a request, as one text: the whole
 * conversation with its system prompt, or what is new since the user last
 * wrote. A single user message is sent as it is; several turns each go under
 * their role. Empty when there is nothing to read, null when it is more than
 * a decision model is given.
 */
export function decisionInput(
  texts: readonly RequestText[],
  reads: WorkflowDecisionNode['reads'] = 'conversation',
): string | null {
  const all = turns(reads === 'latest' ? latestTexts(texts) : texts);
  const text =
    all.length === 1 && all[0].role === 'user'
      ? all[0].text
      : all.map((turn) => `${turn.role}: ${turn.text}`).join('\n\n');
  return text.length > WORKFLOW_DECISION_MAX_CHARS ? null : text;
}

function round(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 1000) / 1000
    : null;
}

/** The numbers of an answer, for the trace. Never the text it was about. */
function answerDetail(answer: DecisionAnswer | null): WorkflowTraceDetail {
  if (!answer) return {};
  if (answer.type === 'predicate') return { probability: round(answer.probability) };
  if (answer.type === 'choice') {
    return { choice: String(answer.choice).slice(0, 40), confidence: round(answer.confidence) };
  }
  return answer.type === 'refusal' ? { refused: true } : {};
}

interface Decided {
  /** `yes`, `no`, an option, or `unsure`. */
  verdict: string;
  detail: WorkflowTraceDetail;
  /** The call to the model, when it answered. Its price is not known to the gateway. */
  usage?: StepUsage;
}

/** Asks the step's question. A model that fails, declines or is missing answers `unsure`. */
async function ask(
  node: WorkflowDecisionNode,
  input: string,
  decide: WorkflowDecide,
): Promise<Decided> {
  const ref = node.decision;
  const base: WorkflowTraceDetail = { decision: ref?.provider ?? null, kind: node.kind };
  try {
    if (!ref) throw new Error('no_decision_model');
    const decided = await withTimeout(decide(ref, decisionQuestion(node), input), ref.timeoutMs);
    const verdict = decisionOutput(node, decided.answer);
    const detail = { ...base, model: decided.model, ...answerDetail(decided.answer), verdict };
    const usage: StepUsage = {
      calls: 1,
      inputTokens: decided.usage?.inputTokens ?? 0,
      outputTokens: decided.usage?.outputTokens ?? 0,
      costUsd: null,
    };
    return {
      verdict,
      detail: decided.tokens ? { ...detail, tokens: decided.tokens } : detail,
      usage,
    };
  } catch (error) {
    const verdict = WORKFLOW_DECISION_UNSURE;
    const detail = { ...base, model: ref?.model ?? null, verdict, failed: failureReason(error) };
    return { verdict, detail };
  }
}

/** An answer too long for a decision model: nobody can tell, so a person looks. */
function tooLong(node: WorkflowDecisionNode): Decided {
  const verdict = WORKFLOW_DECISION_UNSURE;
  return { verdict, detail: { kind: node.kind, verdict, skipped: 'too_long' } };
}

/**
 * A Decision step on the request: a decision model answers the step's
 * question, and the request takes the branch of the answer.
 */
export async function runDecision(
  node: WorkflowDecisionNode,
  input: WorkflowInput,
  decide: WorkflowDecide,
): Promise<StepOutcome> {
  const text = decisionInput(input.texts.read(), node.reads);
  // Nothing to read, or too much: nobody can tell, which is what `unsure` is for.
  if (text === null || text === '') {
    const skipped = text === null ? 'too_long' : 'no_message';
    const verdict = WORKFLOW_DECISION_UNSURE;
    return { output: verdict, detail: { kind: node.kind, verdict, skipped } };
  }
  const { verdict, detail, usage } = await ask(node, text, decide);
  return { output: verdict, detail, usage };
}

/**
 * A Decision step placed after the model: the question is asked about the
 * answer. Yes stops it, no lets it out, and an answer the model cannot settle
 * is held back for a person to review.
 */
export async function runDecisionOnAnswer(
  node: WorkflowDecisionNode,
  answer: WorkflowAnswer,
  decide: WorkflowDecide,
): Promise<StepOutcome> {
  if (answer.text.trim() === '') {
    return { output: 'next', detail: { kind: node.kind, verdict: 'no', skipped: 'no_answer' } };
  }
  const asked = answer.userText.slice(0, WORKFLOW_CONTEXT_MAX_CHARS);
  const text = asked ? `user: ${asked}\n\nassistant: ${answer.text}` : answer.text;
  const { verdict, detail, usage }: Decided =
    answer.text.length > WORKFLOW_DECISION_MAX_CHARS
      ? tooLong(node)
      : await ask(node, text, decide);
  if (verdict === 'yes') {
    const blocked = node.message || DECISION_BLOCKED_MESSAGE;
    return { output: null, blocked, detail: { ...detail, blocked: true }, usage };
  }
  if (verdict === WORKFLOW_DECISION_UNSURE) {
    const blocked = node.reviewMessage || DECISION_REVIEW_MESSAGE;
    return { output: null, blocked, review: true, detail: { ...detail, review: true }, usage };
  }
  return { output: 'next', detail, usage };
}
