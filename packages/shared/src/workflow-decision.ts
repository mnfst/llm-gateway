import type { DecisionAnswer, DecisionQuestion } from './decisions';
import type { GuardrailProviderId } from './guardrail-types';

/**
 * The Decision step: a decision model answers one typed question about the
 * request (or about the model's answer), and the workflow branches on it.
 *
 *  - `predicate`: a yes/no question. Two thresholds on the probability of yes
 *    give three branches: `yes`, `unsure` and `no`.
 *  - `choice`: one branch per option, and `unsure` when the model is not
 *    confident enough in the option it picked.
 *
 * `unsure` is also where a failed or refused decision goes, so the workflow
 * always says what happens when nobody can tell.
 */
export const WORKFLOW_DECISION_KINDS = ['predicate', 'choice'] as const;
export type WorkflowDecisionKind = (typeof WORKFLOW_DECISION_KINDS)[number];

export const WORKFLOW_DECISION_UNSURE = 'unsure';
export const WORKFLOW_DECISION_PREDICATE_PORTS = ['yes', WORKFLOW_DECISION_UNSURE, 'no'] as const;

/** Where the step sits: on the request it branches, on the answer it allows, holds or blocks. */
export const WORKFLOW_DECISION_PLACES = ['request', 'response'] as const;
export type WorkflowDecisionPlace = (typeof WORKFLOW_DECISION_PLACES)[number];

export const WORKFLOW_DECISION_LIMITS = {
  choices: 8,
  description: 200,
  instructions: 2000,
  model: 128,
  yesAtDefault: 0.8,
  noBelowDefault: 0.3,
  minConfidenceDefault: 0.6,
  timeoutMin: 200,
  timeoutMax: 30_000,
  timeoutDefault: 5_000,
} as const;

/** A choice is a branch name: short, lower case, and never the reserved `unsure`. */
export const WORKFLOW_DECISION_CHOICE_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** The decision model of the account's Decision models page that a step asks. */
export interface WorkflowDecisionRef {
  /** Id of the connection. */
  id: string;
  provider: GuardrailProviderId;
  /** A model other than the connection's own, when the service has several. */
  model: string | null;
  timeoutMs: number;
}

export interface WorkflowDecisionChoice {
  value: string;
  description: string;
}

/**
 * What a step placed before the model reads of the request: the whole
 * conversation with its system prompt, or only what is new since the user
 * last wrote (their message, and what tools answered after it). A caller
 * resends the earlier turns with every request: reading them again costs a
 * call each time, and skipping them trusts that they were read when they
 * were new.
 */
export const WORKFLOW_READS = ['conversation', 'latest'] as const;
export type WorkflowReads = (typeof WORKFLOW_READS)[number];

export interface WorkflowDecisionSettings {
  /** Null until a decision model is picked. */
  decision: WorkflowDecisionRef | null;
  place: WorkflowDecisionPlace;
  /** Before the model: what the question is asked about. */
  reads: WorkflowReads;
  kind: WorkflowDecisionKind;
  /** The question asked about the request, or about the answer. */
  instructions: string;
  /** Predicate: `yes` from this probability up. */
  yesAt: number;
  /** Predicate: `no` under this probability. Between the two: `unsure`. */
  noBelow: number;
  choices: WorkflowDecisionChoice[];
  /** Choice: `unsure` when the confidence in the picked option is under this. */
  minConfidence: number;
  /** After the model: sent instead of the answer on `yes`. */
  message: string;
  /** After the model: sent instead of the answer on `unsure`, while a person looks. */
  reviewMessage: string;
}

/** The branches of a Decision step, in display order. After the model it has one way on. */
export function decisionPorts(
  node: Pick<WorkflowDecisionSettings, 'place' | 'kind' | 'choices'>,
): string[] {
  if (node.place === 'response') return ['next'];
  if (node.kind === 'predicate') return [...WORKFLOW_DECISION_PREDICATE_PORTS];
  return [...node.choices.map((choice) => choice.value), WORKFLOW_DECISION_UNSURE];
}

/** The typed question a step sends to its decision model. */
export function decisionQuestion(
  node: Pick<WorkflowDecisionSettings, 'kind' | 'instructions' | 'choices'>,
): DecisionQuestion {
  if (node.kind === 'predicate') {
    return { type: 'predicate', name: 'decision', instructions: node.instructions };
  }
  return {
    type: 'choice',
    name: 'decision',
    instructions: node.instructions,
    choices: node.choices.map((choice) =>
      choice.description
        ? { value: choice.value, description: choice.description }
        : { value: choice.value },
    ),
  };
}

function choiceOutput(node: WorkflowDecisionSettings, answer: DecisionAnswer): string {
  if (answer.type !== 'choice') return WORKFLOW_DECISION_UNSURE;
  const picked = String(answer.choice);
  if (!node.choices.some((choice) => choice.value === picked)) return WORKFLOW_DECISION_UNSURE;
  const listed = answer.probabilities?.find((entry) => String(entry.value) === picked);
  const confidence = answer.confidence ?? listed?.probability;
  // A model that gives no confidence cannot be held to a minimum: only a step that asks for none trusts it.
  if (confidence === undefined) return node.minConfidence <= 0 ? picked : WORKFLOW_DECISION_UNSURE;
  // A confidence that is not a number is no confidence.
  return confidence >= node.minConfidence ? picked : WORKFLOW_DECISION_UNSURE;
}

/**
 * The branch an answer takes: `yes`, `no` or an option, and `unsure` for an
 * answer under the thresholds, a refusal, or no answer at all.
 */
export function decisionOutput(
  node: WorkflowDecisionSettings,
  answer: DecisionAnswer | null,
): string {
  if (!answer) return WORKFLOW_DECISION_UNSURE;
  if (node.kind === 'choice') return choiceOutput(node, answer);
  if (answer.type !== 'predicate' || !Number.isFinite(answer.probability)) {
    return WORKFLOW_DECISION_UNSURE;
  }
  if (answer.probability >= node.yesAt) return 'yes';
  return answer.probability < node.noBelow ? 'no' : WORKFLOW_DECISION_UNSURE;
}
