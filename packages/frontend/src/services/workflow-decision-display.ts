import {
  DECISION_MODELS,
  GUARDRAIL_PROVIDER_BY_ID,
  WORKFLOW_DECISION_UNSURE,
  WORKFLOW_NODE_LABELS,
  isGuardrailProviderId,
  type WorkflowDecisionKind,
  type WorkflowDecisionNode,
  type WorkflowDecisionPlace,
  type WorkflowDecisionRef,
  type WorkflowReads,
  type WorkflowTraceStep,
} from 'manifest-shared';
import { toPercent } from './workflow-decision.js';
import { failureWords } from './workflow-failures.js';

/** How a Decision step and what it answered read on the canvas, in its form and in a run. */

export const DECISION_KIND_OPTIONS: { value: WorkflowDecisionKind; label: string }[] = [
  { value: 'predicate', label: 'Yes or no' },
  { value: 'choice', label: 'Choice' },
];

export const DECISION_KIND_HINTS: Record<WorkflowDecisionKind, string> = {
  predicate: 'Three branches: yes, unsure and no.',
  choice: 'One branch per option, and "unsure" when the model is not confident enough.',
};

/** What a Decision step placed after the model does. */
export const ANSWER_DECISION_HINT =
  'Ask a decision model about the answer: let it out, hold it for review, or block it.';

const QUESTION_HINTS: Record<WorkflowDecisionPlace, Record<WorkflowDecisionKind, string>> = {
  request: {
    predicate: 'Asked about the request. It must have a yes or no answer.',
    choice: 'Asked about the request. The model answers with one of the options below.',
  },
  response: {
    predicate:
      'Asked about the answer of the model. It must have a yes or no answer: yes blocks the answer.',
    choice: 'After the model, a decision is a yes or no question.',
  },
};

export function questionHint(node: Pick<WorkflowDecisionNode, 'place' | 'kind'>): string {
  return QUESTION_HINTS[node.place][node.kind];
}

/** What happens when no answer comes in time. */
export function timeoutHint(place: WorkflowDecisionPlace): string {
  return place === 'response'
    ? 'With no answer in time, the answer is held for review.'
    : 'With no answer in time, the step takes the unsure branch.';
}

/** What a step placed before the model reads of the request. */
export const READS_OPTIONS: { value: WorkflowReads; label: string }[] = [
  { value: 'conversation', label: 'The whole conversation' },
  { value: 'latest', label: 'The last message and what follows it' },
];

export const READS_HINTS: Record<WorkflowReads, string> = {
  conversation:
    'Every message of the request, with its system prompt. Earlier turns are read again on each request.',
  latest:
    'What is new since the user last wrote: their message, and what tools answered after it. Earlier turns are not read again.',
};

/** The two thresholds in one sentence: "Yes from 80%, no under 30%, unsure in between." */
export function thresholdSentence(
  node: Pick<WorkflowDecisionNode, 'place' | 'yesAt' | 'noBelow'>,
): string {
  const yes = toPercent(node.yesAt);
  const no = toPercent(node.noBelow);
  const words =
    node.place === 'response'
      ? { yes: 'Blocked', no: 'let out', unsure: 'held for review', only: 'Held for review' }
      : { yes: 'Yes', no: 'no', unsure: 'unsure', only: 'Unsure' };
  const start = `${words.yes} from ${yes}%, ${words.no} under ${no}%`;
  if (no >= yes) return `${start}. ${words.only} only when the model cannot answer.`;
  return `${start}, ${words.unsure} in between.`;
}

const MODEL_NAMES = new Map(DECISION_MODELS.map((model) => [model.id, model.name]));

/** The model a step asks, by name: its own, else the service it goes through. */
export function decisionModelName(ref: WorkflowDecisionRef): string {
  if (ref.model) return MODEL_NAMES.get(ref.model) ?? ref.model;
  return GUARDRAIL_PROVIDER_BY_ID[ref.provider].name;
}

/** Second line of a Decision step on the canvas: who answers, and what. */
export function decisionSummary(node: WorkflowDecisionNode): string {
  if (!node.decision) return 'Choose a decision model';
  const question = node.instructions.trim() || 'no question yet';
  return `${decisionModelName(node.decision)} · ${question}`;
}

/** What kind of step ran, with the model that answered: "Decision · typesafe-ai/jev". */
export function decisionStepKind(step: WorkflowTraceStep): string {
  const kind = WORKFLOW_NODE_LABELS.decision;
  const { model, decision } = step.detail;
  if (typeof model === 'string' && model !== '') return `${kind} · ${model}`;
  return isGuardrailProviderId(decision)
    ? `${kind} · ${GUARDRAIL_PROVIDER_BY_ID[decision].name}`
    : kind;
}

const VERDICT_WORDS: Record<string, string> = { yes: 'Yes', no: 'No', unsure: 'Unsure' };

function share(value: unknown): string | null {
  return typeof value === 'number' ? `${toPercent(value)}%` : null;
}

/** What became of the answer a step placed after the model was asked about. */
function answerFate(step: WorkflowTraceStep): string {
  if (step.detail.blocked === true) return 'Blocked';
  return step.detail.review === true ? 'Held for review' : 'Let out';
}

/** Why a step has no answer of its model to show, or null when it has one. */
function noAnswerReason(step: WorkflowTraceStep): string | null {
  const { failed, refused, skipped } = step.detail;
  if (typeof failed === 'string') return `Could not answer (${failureWords(failed)})`;
  if (refused === true) return 'Declined to answer';
  if (skipped === 'no_answer') return 'No answer to read';
  if (skipped === 'too_long') return 'Too long to read';
  return typeof skipped === 'string' ? 'No message to read' : null;
}

/**
 * What a Decision step answered in a run: "Yes · 97%", "billing · 91%",
 * "Could not answer (timeout) · unsure"; after the model, what became of the
 * answer: "Let out · 2%", "Held for review · 52%", "Blocked · 99%".
 */
export function decisionOutcome(step: WorkflowTraceStep): string {
  const { verdict, probability, choice, confidence } = step.detail;
  const onAnswer = step.phase === 'response';
  const branch = String(verdict ?? step.output ?? WORKFLOW_DECISION_UNSURE);
  const reason = noAnswerReason(step);
  if (reason) return `${reason} · ${onAnswer ? answerFate(step).toLowerCase() : branch}`;
  const word = onAnswer ? answerFate(step) : (VERDICT_WORDS[branch] ?? branch);
  // A choice the model was not confident in: say which one it leaned to.
  const leaning = branch === WORKFLOW_DECISION_UNSURE && typeof choice === 'string' ? choice : null;
  const numbers = [leaning, share(probability) ?? share(confidence)].filter(Boolean).join(' ');
  return numbers ? `${word} · ${numbers}` : word;
}
