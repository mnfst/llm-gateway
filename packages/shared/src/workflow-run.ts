import type { WorkflowDefinition, WorkflowNodeType, WorkflowPhase } from './workflow';

/** What a run of a workflow leaves behind, and the API shapes built on it. */

export type WorkflowTraceDetail = Record<string, string | number | boolean | null>;

export interface WorkflowTraceStep {
  nodeId: string;
  type: WorkflowNodeType;
  label: string;
  phase: WorkflowPhase;
  /** Port taken out of the node; null on a step that ends the path. */
  output: string | null;
  durationMs: number;
  /** Counts and verdicts only: never the text of a message or a value found in it. */
  detail: WorkflowTraceDetail;
}

/**
 * How a run ended: on a model, on a refusal, on an answer held back until a
 * person has looked (`review`), or on a broken workflow.
 */
export type WorkflowOutcome = 'model' | 'blocked' | 'review' | 'error';

/** Tokens and cost of the calls the steps made to connected services. */
export interface WorkflowStepUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Null when the price of one of the models is unknown. */
  costUsd: number | null;
}

export interface WorkflowRunResult {
  steps: WorkflowTraceStep[];
  outcome: WorkflowOutcome;
  /** Model step the request ended on; null when it was blocked or the walk failed. */
  inferenceNodeId: string | null;
  /** The custom tier the model step uses. Null for the key's default route, and when no model was reached. */
  tier: string | null;
  /** Step that refused the request, and the answer it gave. */
  blocked: { nodeId: string; message: string } | null;
  /** Metadata returned to the caller with the response. */
  metadata: Record<string, string>;
  /** Values replaced in the request (masked or removed) and put back in the answer. */
  masked: number;
  restored: number;
  /** What the steps' calls to connected services consumed, on top of the request's model. */
  usage: WorkflowStepUsage;
  durationMs: number;
  error: string | null;
  /** The review that keeps the answer a step held for a person, when it could be kept. */
  reviewId?: string;
}

export const WORKFLOW_ISSUE_CODES = [
  'dangling_output',
  'missing_model',
  'missing_key',
  'missing_value',
  'missing_question',
  'missing_guardrail',
  'missing_message',
  'misplaced',
  'unsupported_action',
  'missing_decision',
  'missing_choices',
] as const;
export type WorkflowIssueCode = (typeof WORKFLOW_ISSUE_CODES)[number];

/** Something that must be fixed before a workflow can be saved. */
export interface WorkflowIssue {
  nodeId: string;
  port: string | null;
  code: WorkflowIssueCode;
  message: string;
}

/** `GET/PUT /api/v1/routing/:agentName/workflow` */
export interface WorkflowState {
  /**
   * True when the key has a saved workflow: its requests go through it. False
   * while the definition is the one worked out from the key's routing (its
   * default route, and one branch per custom tier), served as it always was.
   */
  saved: boolean;
  definition: WorkflowDefinition;
  issues: WorkflowIssue[];
  updated_at: string | null;
  /** Why the saved steps cannot run at all; `definition` is then the default one. */
  problem?: string;
}

/** `POST /api/v1/routing/:agentName/workflow/test` */
export interface WorkflowTestInput {
  definition?: WorkflowDefinition;
  message: string;
  metadata?: Record<string, string>;
  headers?: Record<string, string>;
}

/**
 * Result of a test run. The steps before the model run for real; the model
 * itself is not called. `sent` is the test message as the model would get it,
 * and `restored` what the Restore step makes of an answer that repeats it.
 */
export interface WorkflowTestResult extends WorkflowRunResult {
  preview: { sent: string; restored: string | null } | null;
}

/** `GET /api/v1/routing/:agentName/workflow/runs` */
export interface WorkflowRunRecord {
  id: string;
  created_at: string;
  request_id: string | null;
  result: WorkflowRunResult;
}
