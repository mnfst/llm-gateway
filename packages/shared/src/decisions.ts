/**
 * The Decisions format: typed questions about an input, answered with
 * probabilities. It is OpenAI's `POST /v1/decisions`, which Vercel AI Gateway
 * accepts for every decision model. The gateway speaks it on its own
 * `/v1/decisions` and translates it for the services with another format
 * (Gemini Decisions, TypeSafe's System One).
 */

export const DECISION_QUESTION_TYPES = ['predicate', 'choice', 'score'] as const;
export type DecisionQuestionType = (typeof DECISION_QUESTION_TYPES)[number];

interface DecisionQuestionBase {
  /** Unique in the request. The answer carries it back; null when omitted. */
  name?: string;
  instructions: string;
}

/** A yes/no question: the answer is the probability of yes. */
export interface DecisionPredicateQuestion extends DecisionQuestionBase {
  type: 'predicate';
}

export interface DecisionChoice {
  value: string | boolean;
  description?: string;
}

export interface DecisionChoiceQuestion extends DecisionQuestionBase {
  type: 'choice';
  choices: DecisionChoice[];
}

export interface DecisionLevel {
  label: string;
  description?: string;
}

/** A rating on ordered levels: the answer is the weighted average of their indexes, from 0. */
export interface DecisionScoreQuestion extends DecisionQuestionBase {
  type: 'score';
  levels: DecisionLevel[];
}

export type DecisionQuestion =
  DecisionPredicateQuestion | DecisionChoiceQuestion | DecisionScoreQuestion;

export type DecisionInputPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_json'; data: unknown }
  | { type: 'input_image'; image_url: string; detail?: string };

export interface DecisionInputMessage {
  role: string;
  content: string | DecisionInputPart[];
}

/** What the questions are about: a text, or messages. Every question sees all of it. */
export type DecisionInput = string | DecisionInputMessage[];

export interface DecisionRequest {
  model: string;
  input: DecisionInput;
  questions: DecisionQuestion[];
}

export interface DecisionPredicateAnswer {
  type: 'predicate';
  name: string | null;
  /** Probability that the answer is yes, from 0 to 1. */
  probability: number;
}

export interface DecisionChoiceAnswer {
  type: 'choice';
  name: string | null;
  choice: string | boolean;
  /** Only when the model gives it. */
  confidence?: number;
  probabilities?: { value: string | boolean; probability: number }[];
}

export interface DecisionScoreAnswer {
  type: 'score';
  name: string | null;
  score: number;
  confidence?: number;
  probabilities?: { value: number; label: string; probability: number }[];
}

/** The model declined to answer that question. The others are still answered. */
export interface DecisionRefusal {
  type: 'refusal';
  name: string | null;
}

export type DecisionAnswer =
  DecisionPredicateAnswer | DecisionChoiceAnswer | DecisionScoreAnswer | DecisionRefusal;

export interface DecisionUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface DecisionResponse {
  model: string;
  /** One answer per question, in the order of the questions. */
  answers: DecisionAnswer[];
  usage: DecisionUsage;
}

export const DECISION_LIMITS = {
  questions: 50,
  choices: 255,
  levels: 10,
  instructions: 8000,
  name: 64,
  /** Characters of input the gateway accepts on its own endpoint. */
  input: 1_000_000,
} as const;
