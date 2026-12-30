import {
  WORKFLOW_DECISION_UNSURE,
  decisionOutput,
  decisionQuestion,
  type DecisionAnswer,
  type WorkflowDecisionNode,
  type WorkflowTraceDetail,
} from 'manifest-shared';
import type { RequestText } from './workflow-body-text';
import type { WorkflowAnswer } from './workflow-guardrail';
import { WORKFLOW_MESSAGE_MAX_CHARS } from './workflow-request';
import {
  failureReason,
  withTimeout,
  type StepOutcome,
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

/** The messages of a request, system prompts left out: they are instructions, not the request. */
function turns(texts: readonly RequestText[]): Turn[] {
  const byMessage = new Map<number, Turn>();
  for (const { role, message, text } of texts) {
    if (role === 'system' || text.trim() === '') continue;
    const turn = byMessage.get(message);
    if (turn) turn.text += `\n${text}`;
    else byMessage.set(message, { role, text });
  }
  return [...byMessage.values()];
}

/**
 * The request as one text a decision model can read. A single user message is
 * sent as it is; a conversation becomes its last messages, each under its
 * role, as many as fit.
 */
export function decisionInput(texts: readonly RequestText[]): string {
  const all = turns(texts);
  if (all.length === 1 && all[0].role === 'user') {
    return all[0].text.slice(0, WORKFLOW_MESSAGE_MAX_CHARS);
  }
  const kept: string[] = [];
  let size = 0;
  for (const turn of [...all].reverse()) {
    const line = `${turn.role}: ${turn.text}`;
    if (kept.length > 0 && size + line.length > WORKFLOW_MESSAGE_MAX_CHARS) break;
    kept.unshift(line.slice(0, WORKFLOW_MESSAGE_MAX_CHARS));
    size += line.length;
  }
  return kept.join('\n\n');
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
    return { verdict, detail: decided.tokens ? { ...detail, tokens: decided.tokens } : detail };
  } catch (error) {
    const verdict = WORKFLOW_DECISION_UNSURE;
    const detail = { ...base, model: ref?.model ?? null, verdict, failed: failureReason(error) };
    return { verdict, detail };
  }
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
  const text = decisionInput(input.texts.read());
  if (text === '') {
    const verdict = node.kind === 'predicate' ? 'no' : WORKFLOW_DECISION_UNSURE;
    return { output: verdict, detail: { kind: node.kind, verdict, skipped: 'no_message' } };
  }
  const { verdict, detail } = await ask(node, text, decide);
  return { output: verdict, detail };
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
  const said = answer.text.slice(0, WORKFLOW_MESSAGE_MAX_CHARS);
  const asked = answer.userText.slice(0, WORKFLOW_MESSAGE_MAX_CHARS);
  const text = asked ? `user: ${asked}\n\nassistant: ${said}` : said;
  const { verdict, detail } = await ask(node, text, decide);
  if (verdict === 'yes') {
    const blocked = node.message || DECISION_BLOCKED_MESSAGE;
    return { output: null, blocked, detail: { ...detail, blocked: true } };
  }
  if (verdict === WORKFLOW_DECISION_UNSURE) {
    const blocked = node.reviewMessage || DECISION_REVIEW_MESSAGE;
    return { output: null, blocked, review: true, detail: { ...detail, review: true } };
  }
  return { output: 'next', detail };
}
