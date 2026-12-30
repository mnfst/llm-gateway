import type {
  DecisionAnswer,
  DecisionQuestion,
  GuardrailCheckResult,
  KnownValue,
  ModelRoute,
  WorkflowClassifierNode,
  WorkflowDecisionRef,
  WorkflowGuardAiDetection,
  WorkflowGuardNode,
  WorkflowGuardrailRef,
  WorkflowPhase,
  WorkflowTraceDetail,
} from 'manifest-shared';
import type { WorkflowRequestTexts } from './workflow-body-text';

/** What a workflow can read from a request, and change in it. */
export interface WorkflowInput {
  metadata: Record<string, string>;
  headers: Record<string, string>;
  texts: WorkflowRequestTexts;
}

/** Tokens and cost of the model calls one step made. */
export interface StepUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Null when the price of the model is unknown. */
  costUsd: number | null;
}

/** A classifier step whose model has been chosen. */
export type RoutedClassifierNode = WorkflowClassifierNode & { route: ModelRoute };

/** What the classifier answered: the highest "yes" probability, and the one of each question. */
export interface WorkflowClassification {
  score: number;
  scores?: number[];
  usage?: StepUsage;
}

/** Asks the classifier model the step's yes/no questions about a message. */
export type WorkflowClassify = (
  node: RoutedClassifierNode,
  message: string,
) => Promise<WorkflowClassification>;

/** A guardrail whose detection model has been chosen. */
export type GuardWithAi = WorkflowGuardNode & {
  ai: WorkflowGuardAiDetection & { route: ModelRoute };
};

export interface WorkflowDetection {
  values: KnownValue[];
  usage?: StepUsage;
}

/** Asks the detection model for the names, organizations or addresses in the texts. */
export type WorkflowDetect = (node: GuardWithAi, texts: string[]) => Promise<WorkflowDetection>;

/** What a connected guardrail is asked: the texts of a request, or an answer. */
export interface GuardrailQuestion {
  texts: string[];
  phase: WorkflowPhase;
  /** For an answer: the last thing the user wrote. */
  userText?: string;
}

/** Asks a guardrail of the account's Guardrails page. Rejects with a short reason. */
export type WorkflowGuardrailCheck = (
  ref: WorkflowGuardrailRef,
  question: GuardrailQuestion,
) => Promise<GuardrailCheckResult>;

/** What a decision model answered to the question of a step. */
export interface WorkflowDecided {
  /** Null when the model gave no answer to the question. */
  answer: DecisionAnswer | null;
  /** The model that answered. */
  model: string | null;
  tokens?: number;
}

/** Asks a decision model of the account's Decision models page. Rejects with a short reason. */
export type WorkflowDecide = (
  ref: WorkflowDecisionRef,
  question: DecisionQuestion,
  input: string,
) => Promise<WorkflowDecided>;

/** The calls a workflow makes outside itself: to a model, a guardrail or a decision model. */
export interface WorkflowDeps {
  classify: WorkflowClassify;
  detect: WorkflowDetect;
  check: WorkflowGuardrailCheck;
  decide: WorkflowDecide;
}

export interface StepOutcome {
  /** Port taken out of the step; null when the step ends the path. */
  output: string | null;
  detail: WorkflowTraceDetail;
  /** Set when the step refuses the request: the answer sent to the caller. */
  blocked?: string;
  /** With `blocked`: held until a person has looked, not refused. */
  review?: boolean;
  usage?: StepUsage;
}

const TIMED_OUT = Symbol('workflow-step-timeout');
const FAILURE_REASON_RE = /^[a-z0-9_]{1,40}$/;

/** Only short machine tokens reach the trace, never a raw error message. */
export function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return FAILURE_REASON_RE.test(message) ? message : 'error';
}

/**
 * Waits for a model call, up to a limit. The call is never aborted on timeout:
 * a cold model keeps warming up behind it. Its late rejection is swallowed so
 * it cannot crash the process.
 */
export async function withTimeout<T>(call: Promise<T>, timeoutMs: number): Promise<T> {
  call.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  try {
    const outcome = await Promise.race([call, timeout]);
    if (outcome === TIMED_OUT) throw new Error('timeout');
    return outcome;
  } finally {
    clearTimeout(timer);
  }
}

/** What a step's own model calls cost, for its line of the trace. */
export function usageDetail(usage: StepUsage | undefined): WorkflowTraceDetail {
  if (!usage) return {};
  return { tokens: usage.inputTokens + usage.outputTokens, costUsd: usage.costUsd };
}
