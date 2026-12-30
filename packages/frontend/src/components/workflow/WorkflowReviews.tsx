import { createSignal, For, Match, Show, Switch, type Component } from 'solid-js';
import { WORKFLOW_REVIEW_PENDING_DAYS, type WorkflowReviewSummary } from 'manifest-shared';
import { toast } from '../../services/toast-store.js';
import {
  REVIEW_EMPTY_COPY,
  REVIEW_FILTERS,
  REVIEW_STATUS_LABELS,
} from '../../services/workflow-review-display.js';
import {
  createReviewInbox,
  REVIEW_LIST_LIMIT,
  type ReviewInbox,
} from '../../services/workflow-review-inbox.js';
import ErrorState from '../ErrorState.jsx';
import WorkflowReviewDialog from './WorkflowReviewDialog.jsx';
import WorkflowReviewList from './WorkflowReviewList.jsx';
import '../../styles/workflow-reviews.css';

interface WorkflowReviewsProps {
  /** Name of the key whose held answers are listed. */
  agentName: string;
}

/** Waiting / Released / Kept back / Expired: one state at a time, as the API lists them. */
const ReviewFilter: Component<{ inbox: ReviewInbox }> = (props) => (
  <div class="panel__tabs" role="group" aria-label="Show the answers that are">
    <For each={REVIEW_FILTERS}>
      {(status) => (
        <button
          type="button"
          class="panel__tab"
          classList={{ 'panel__tab--active': props.inbox.filter() === status }}
          aria-pressed={props.inbox.filter() === status}
          onClick={() => props.inbox.setFilter(status)}
        >
          {REVIEW_STATUS_LABELS[status]}
        </button>
      )}
    </For>
  </div>
);

/** The title with the count of the answers waiting, the filter and Refresh. */
const ReviewsHeader: Component<{ inbox: ReviewInbox }> = (props) => (
  <header class="wf-reviews__header">
    <div class="wf-reviews__heading">
      <h3 class="panel__title wf-reviews__title" id="wf-reviews-title">
        Held for review
      </h3>
      <Show when={props.inbox.pending() > 0}>
        <span class="status-badge wf-review-badge--warning">{props.inbox.pending()} waiting</span>
      </Show>
    </div>
    <div class="wf-reviews__tools">
      <ReviewFilter inbox={props.inbox} />
      <button
        type="button"
        class="btn btn--outline btn--sm"
        onClick={() => void props.inbox.refresh()}
      >
        Refresh
      </button>
    </div>
  </header>
);

const ReviewsBody: Component<{
  inbox: ReviewInbox;
  onOpen: (review: WorkflowReviewSummary) => void;
}> = (props) => (
  <Switch>
    <Match when={props.inbox.failed()}>
      <ErrorState
        title="The held answers could not be loaded"
        message="Check your connection, then try again."
        onRetry={() => void props.inbox.refresh()}
      />
    </Match>
    <Match when={props.inbox.loading()}>
      <p class="wf-reviews__empty" role="status">
        Loading the held answers...
      </p>
    </Match>
    <Match when={props.inbox.reviews()!.length === 0}>
      <p class="wf-reviews__empty">{REVIEW_EMPTY_COPY[props.inbox.filter()]}</p>
    </Match>
    <Match when={true}>
      <WorkflowReviewList
        reviews={props.inbox.reviews()!}
        status={props.inbox.filter()}
        stepName={props.inbox.stepName}
        onOpen={props.onOpen}
      />
      <Show when={props.inbox.reviews()!.length >= REVIEW_LIST_LIMIT}>
        <p class="wf-reviews__more">Showing the {REVIEW_LIST_LIMIT} latest.</p>
      </Show>
    </Match>
  </Switch>
);

/**
 * The answers a step of this key's workflow held for a person: the ones
 * waiting first, with the ones already released, kept back or expired behind a
 * filter. Opening one shows its text and the two decisions. Self-contained:
 * it reads and refreshes its own list.
 */
export const WorkflowReviews: Component<WorkflowReviewsProps> = (props) => {
  const inbox = createReviewInbox(() => props.agentName);
  const [opened, setOpened] = createSignal<WorkflowReviewSummary | null>(null);

  const decided = (message: string) => {
    setOpened(null);
    toast.success(message);
    void inbox.refresh();
  };

  return (
    <section class="panel wf-reviews" aria-labelledby="wf-reviews-title">
      <ReviewsHeader inbox={inbox} />
      <p class="wf-reviews__hint">
        A step can hold an answer for a person. Release it and the caller can read it. Keep it back
        and it is deleted. An answer nobody decides on is deleted after{' '}
        {WORKFLOW_REVIEW_PENDING_DAYS} days.
      </p>
      <ReviewsBody inbox={inbox} onOpen={setOpened} />
      <Show when={opened()} keyed>
        {(review) => (
          <WorkflowReviewDialog
            review={review}
            stepName={inbox.stepName(review.node_id)}
            onClose={() => setOpened(null)}
            onDecided={decided}
            onStale={() => void inbox.refresh()}
          />
        )}
      </Show>
    </section>
  );
};
