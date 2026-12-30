import { For, Show, type Component } from 'solid-js';
import type { WorkflowReviewStatus, WorkflowReviewSummary } from 'manifest-shared';
import { formatTime } from '../../services/formatters.js';
import { reviewSize } from '../../services/workflow-review-display.js';

interface ListProps {
  reviews: WorkflowReviewSummary[];
  /** The state every review of the list is in. */
  status: WorkflowReviewStatus;
  stepName: (nodeId: string) => string;
  onOpen: (review: WorkflowReviewSummary) => void;
}

/** The heading of the date a review was decided on; a state without one has no such column. */
const DECIDED_HEADINGS: Partial<Record<WorkflowReviewStatus, string>> = {
  approved: 'Released on',
  rejected: 'Kept back on',
};

interface RowProps {
  review: WorkflowReviewSummary;
  stepName: string;
  /** Heading of the date it was decided on, when the list has that column. */
  decided: string | undefined;
  onOpen: ListProps['onOpen'];
}

/**
 * One held answer: when it was held, by which step, how long it is. The row
 * opens it on a click; its button does for the keyboard. On a phone the cells
 * stack (workflow-reviews.css) and say their heading themselves (`data-label`).
 */
const ReviewRow: Component<RowProps> = (props) => {
  const held = () => formatTime(props.review.created_at);
  const waiting = () => props.review.status === 'pending';
  return (
    <tr
      class="msg-row--clickable"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('button')) return;
        props.onOpen(props.review);
      }}
    >
      <td class="wf-review-row__date" data-label="Held on">
        {held()}
      </td>
      <td class="wf-review-row__step" data-label="Step">
        <span title={props.stepName}>{props.stepName}</span>
      </td>
      <td data-label="Size">{reviewSize(props.review.chars)}</td>
      <Show when={props.decided}>
        {(heading) => (
          <td data-label={heading()}>
            {props.review.decided_at ? formatTime(props.review.decided_at) : ''}
          </td>
        )}
      </Show>
      <td class="wf-review-row__action">
        <button
          type="button"
          class="btn btn--outline btn--sm"
          aria-label={`${waiting() ? 'Review' : 'Open'} the answer held on ${held()}`}
          onClick={() => props.onOpen(props.review)}
        >
          {waiting() ? 'Review' : 'Open'}
        </button>
      </td>
    </tr>
  );
};

/** The held answers of one state, newest first as the API lists them. */
const WorkflowReviewList: Component<ListProps> = (props) => {
  const decided = () => DECIDED_HEADINGS[props.status];
  return (
    <div class="data-table-scroll">
      <table class="data-table wf-reviews__table">
        <thead>
          <tr>
            <th>Held on</th>
            <th>Step</th>
            <th>Size</th>
            <Show when={decided()}>{(heading) => <th>{heading()}</th>}</Show>
            <th>
              <span class="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={props.reviews}>
            {(review) => (
              <ReviewRow
                review={review}
                stepName={props.stepName(review.node_id)}
                decided={decided()}
                onOpen={props.onOpen}
              />
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
};

export default WorkflowReviewList;
