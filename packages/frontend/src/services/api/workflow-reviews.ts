import type {
  WorkflowReviewDecision,
  WorkflowReviewDetail,
  WorkflowReviewList,
  WorkflowReviewStatus,
  WorkflowReviewSummary,
} from 'manifest-shared';
import { fetchJson, fetchMutate } from './core.js';

export type {
  WorkflowReviewDecision,
  WorkflowReviewDetail,
  WorkflowReviewList,
  WorkflowReviewStatus,
  WorkflowReviewSummary,
};

export interface WorkflowReviewFilter {
  /** Omitted: the reviews in every state. */
  status?: WorkflowReviewStatus;
  /** The key whose held answers are listed. Omitted: every key of the account. */
  agentName?: string;
  limit?: number;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

// A decision is made from the panel of a review, which shows the refusal
// (someone else decided first) where it was caused: no toast on top of it.
const SILENT = { silent: true };

const reviewPath = (id: string, suffix = '') =>
  `/workflow-reviews/${encodeURIComponent(id)}${suffix}`;

/**
 * The answers held for a person, newest first, with how many are waiting
 * whatever the filter. Never cached: the inbox acts on what it reads.
 */
export function listWorkflowReviews(filter: WorkflowReviewFilter = {}) {
  return fetchJson<WorkflowReviewList>(
    '/workflow-reviews',
    {
      status: filter.status,
      agent_name: filter.agentName,
      limit: filter.limit === undefined ? undefined : String(filter.limit),
    },
    { cache: false },
  );
}

/** One review with the text of its answer; `text` is null once the answer is deleted. */
export function getWorkflowReview(id: string) {
  return fetchJson<WorkflowReviewDetail>(reviewPath(id), undefined, { cache: false });
}

/**
 * Releases the answer to the caller (`approve`) or keeps it back for good
 * (`reject`). Refused with the server's sentence when someone decided first.
 */
export function decideWorkflowReview(id: string, decision: WorkflowReviewDecision) {
  return fetchMutate<WorkflowReviewDetail>(
    reviewPath(id, '/decision'),
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ decision }) },
    SILENT,
  );
}
