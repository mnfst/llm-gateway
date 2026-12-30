/**
 * An answer a step placed after the model held back for a person. The caller
 * got the step's message in its place; the answer is kept until someone of
 * the account releases it or keeps it back.
 */
export const WORKFLOW_REVIEW_STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
export type WorkflowReviewStatus = (typeof WORKFLOW_REVIEW_STATUSES)[number];

export const WORKFLOW_REVIEW_DECISIONS = ['approve', 'reject'] as const;
export type WorkflowReviewDecision = (typeof WORKFLOW_REVIEW_DECISIONS)[number];

/** A held answer waits this long for a person, then it is deleted (`expired`). */
export const WORKFLOW_REVIEW_PENDING_DAYS = 7;
/** A review is kept this long, like the run of its request. */
export const WORKFLOW_REVIEW_RETENTION_DAYS = 30;
/** Most answers one account can have waiting. Past it an answer is stopped, not kept. */
export const WORKFLOW_REVIEW_MAX_PENDING = 1_000;
/** Longest answer kept for a review, in characters. A longer one is stopped, not kept. */
export const WORKFLOW_REVIEW_MAX_CHARS = 1_000_000;

/** Header of the answer that was held: the id to ask `GET /v1/reviews/:id` with. */
export const WORKFLOW_REVIEW_HEADER = 'X-Manifest-Workflow-Review';

/** One review in a list: never the answer itself. */
export interface WorkflowReviewSummary {
  id: string;
  agent_name: string;
  /** The request whose answer is held; its run says which step held it and why. */
  request_id: string | null;
  /** The step that held the answer. */
  node_id: string;
  status: WorkflowReviewStatus;
  /** Length of the answer's text, in characters. */
  chars: number;
  created_at: string;
  decided_at: string | null;
}

/** One review, opened by someone of the account. `text` is null once the answer is deleted. */
export interface WorkflowReviewDetail extends WorkflowReviewSummary {
  text: string | null;
}

export interface WorkflowReviewList {
  reviews: WorkflowReviewSummary[];
  /** Answers waiting, whatever the filter of the list. */
  pending: number;
}

/**
 * What the caller reads at `GET /v1/reviews/:id`. The answer comes with
 * `approved` only: `response` is the answer as the API would have given it
 * (a stream is given as the text of its events, in `events`).
 */
export interface WorkflowReviewAnswer {
  id: string;
  object: 'workflow.review';
  status: WorkflowReviewStatus;
  created_at: string;
  decided_at: string | null;
  text?: string;
  response?: unknown;
  events?: string;
}
