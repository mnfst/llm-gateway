import { Show, createResource, type Component } from 'solid-js';
import { isFailedStatus, type WorkflowReviewStatus } from 'manifest-shared';
import { getWorkflowRunOfRequest } from '../services/api/workflow.js';
import { getWorkflowReview } from '../services/api/workflow-reviews.js';
import { keyWorkflowPath } from '../services/key-paths.js';
import {
  WORKFLOW_STOP_LABELS,
  workflowStopOf,
  type WorkflowStop,
  type WorkflowStopSignals,
} from '../services/message-error-taxonomy.js';
import {
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_TONES,
  reviewStateSentence,
} from '../services/workflow-review-display.js';

/** What the note reads of a request: its failure, its key, and whether a provider answered. */
export interface RequestWorkflowNoteProps {
  request: WorkflowStopSignals & {
    id?: string;
    status?: string;
    agent_name?: string | null;
    error_message?: string | null;
  };
  /** A provider answered: the workflow stopped the answer, not the request. */
  answered: boolean;
}

type StoppedRequest = WorkflowStopSignals & { status?: string };

/** How the workflow ended a request that failed; null for a request it did not end. */
function stopOf(request: StoppedRequest): WorkflowStop | null {
  return isFailedStatus(request.status) ? workflowStopOf(request) : null;
}

/** The status of a request in its details: the workflow's own words when it ended the request. */
export function requestWorkflowStatus(request: StoppedRequest): string | null {
  const stop = stopOf(request);
  return stop ? WORKFLOW_STOP_LABELS[stop] : null;
}

/** What the details say in place of an attempt, when the workflow ended a request before any. */
export function requestWorkflowReason(request: StoppedRequest): string | null {
  const stop = stopOf(request);
  return stop ? explanation(stop, false) : null;
}

function explanation(stop: WorkflowStop, answered: boolean): string {
  if (stop === 'could_not_run') {
    return "This key's workflow is switched on but could not run, so the request was stopped before a model was called.";
  }
  return answered
    ? "A step of this key's workflow stopped the answer. The model did answer, and was paid: its attempt below is a success."
    : "A step of this key's workflow stopped this request before a model was called.";
}

interface HeldReview {
  status: WorkflowReviewStatus | null;
  decided_at: string | null;
}

/** The review that keeps the answer of a request, when its run says one does. */
async function reviewOfRequest(requestId: string): Promise<HeldReview | null> {
  const run = await getWorkflowRunOfRequest(requestId).catch(() => null);
  const reviewId = run?.result.reviewId;
  if (!reviewId) return null;
  // A review is deleted after 30 days: the request then only says it was held.
  return getWorkflowReview(reviewId).then(
    (review) => ({ status: review.status, decided_at: review.decided_at }),
    () => ({ status: null, decided_at: null }),
  );
}

const ReviewState: Component<{ review: HeldReview }> = (props) => (
  <p class="request-note__review" data-testid="drawer-review-state">
    <span class="request-note__held">Held for review</span>
    <Show when={props.review.status} fallback={<span>Its review is no longer kept.</span>}>
      {(status) => (
        <>
          <span
            class={`status-badge status-badge--nowrap request-note__state request-note__state--${REVIEW_STATUS_TONES[status()]}`}
          >
            {REVIEW_STATUS_LABELS[status()]}
          </span>
          <span>
            {reviewStateSentence({ status: status(), decided_at: props.review.decided_at })}
          </span>
        </>
      )}
    </Show>
  </p>
);

/**
 * In the details of a request its key's workflow ended: what happened, the
 * message the caller got, whether the answer is held for a review and where
 * that review stands, and the way to the key's Workflow tab. Renders nothing
 * for any other request.
 */
const RequestWorkflowNote: Component<RequestWorkflowNoteProps> = (props) => {
  const stop = () => stopOf(props.request);
  // Only a request a step stopped can have a held answer: no other one asks.
  const [review] = createResource(
    () => (stop() === 'stopped' && props.request.id ? props.request.id : false),
    reviewOfRequest,
  );
  return (
    <Show when={stop()}>
      {(kind) => (
        <section
          class="request-note"
          data-testid="drawer-workflow-note"
          aria-label={WORKFLOW_STOP_LABELS[kind()]}
        >
          <p class="request-note__text">{explanation(kind(), props.answered)}</p>
          <Show when={props.request.error_message?.trim()}>
            {(message) => (
              <p class="request-note__text">
                The caller got this message: <q class="request-note__message">{message()}</q>
              </p>
            )}
          </Show>
          <Show when={review.loading ? null : review()}>
            {(held) => <ReviewState review={held()} />}
          </Show>
          <Show when={props.request.agent_name}>
            {(key) => (
              <a class="request-note__link" href={keyWorkflowPath(key())}>
                Open the Workflow tab of {key()}
              </a>
            )}
          </Show>
        </section>
      )}
    </Show>
  );
};

export default RequestWorkflowNote;
