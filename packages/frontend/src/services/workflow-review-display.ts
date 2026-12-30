import type { WorkflowReviewStatus, WorkflowReviewSummary } from 'manifest-shared';
import { WORKFLOW_REVIEW_PENDING_DAYS } from 'manifest-shared';
import { formatTime } from './formatters.js';

/** The states of a held answer, in the words of the dashboard. */
export const REVIEW_STATUS_LABELS: Record<WorkflowReviewStatus, string> = {
  pending: 'Waiting',
  approved: 'Released',
  rejected: 'Kept back',
  expired: 'Expired',
};

/** The filter of the inbox, in the order it offers them. */
export const REVIEW_FILTERS: readonly WorkflowReviewStatus[] = [
  'pending',
  'approved',
  'rejected',
  'expired',
];

/** What the list says when it has nothing to show under a filter. */
export const REVIEW_EMPTY_COPY: Record<WorkflowReviewStatus, string> = {
  pending: 'No answer is waiting for a review.',
  approved: 'No answer was released.',
  rejected: 'No answer was kept back.',
  expired: 'No answer expired.',
};

/** The pill of a state: the classes of the status badges, `warning` being the amber of the tab. */
export const REVIEW_STATUS_TONES: Record<WorkflowReviewStatus, 'warning' | 'ok' | 'neutral'> = {
  pending: 'warning',
  approved: 'ok',
  rejected: 'neutral',
  expired: 'neutral',
};

type ReviewFate = Pick<WorkflowReviewSummary, 'status' | 'decided_at'>;

/** One sentence on where a held answer stands, and what became of it. */
export function reviewStateSentence(review: ReviewFate): string {
  const when = review.decided_at ? ` on ${formatTime(review.decided_at)}` : '';
  switch (review.status) {
    case 'pending':
      return 'Waiting for a person to release it or keep it back.';
    case 'approved':
      return `Released${when}. The caller can read the answer.`;
    case 'rejected':
      return `Kept back${when}. The answer was deleted.`;
    default:
      return `Nobody decided in ${WORKFLOW_REVIEW_PENDING_DAYS} days. The answer was deleted.`;
  }
}

/** "1,204 characters": the size of a held answer. */
export function reviewSize(chars: number): string {
  return `${chars.toLocaleString('en-US')} character${chars === 1 ? '' : 's'}`;
}
