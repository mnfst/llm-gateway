import { createSignal, Show, type Component } from 'solid-js';
import { WORKFLOW_REVIEW_HEADER, type WorkflowReviewDecision } from 'manifest-shared';

interface DecisionProps {
  /** The decision on its way to the server, if one is. */
  sending: WorkflowReviewDecision | null;
  onDecide: (decision: WorkflowReviewDecision) => void;
  onClose: () => void;
}

/** What releasing does, in one line: nothing is pushed, the caller comes and reads. */
export const ReleaseNote: Component<{ reviewId: string }> = (props) => (
  <p class="wf-review__how">
    Releasing sends nothing to the caller. It reads the answer at{' '}
    <code>GET /v1/reviews/{props.reviewId}</code> with the same key. The id came in the{' '}
    <code>{WORKFLOW_REVIEW_HEADER}</code> response header.
  </p>
);

/**
 * The two answers a person can give on a held answer. Keeping it back deletes
 * it for good, so it asks once more: the same button confirms, which keeps the
 * focus where it is.
 */
const WorkflowReviewDecisionBar: Component<DecisionProps> = (props) => {
  const [confirming, setConfirming] = createSignal(false);
  const busy = () => props.sending !== null;
  const keepBack = () => (confirming() ? props.onDecide('reject') : setConfirming(true));

  return (
    <>
      <Show when={confirming()}>
        <p class="wf-review__confirm" role="alert">
          Keep this answer back? It is deleted for good and the caller never gets it.
        </p>
      </Show>
      <div class="confirm-modal__footer">
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          onClick={() => (confirming() ? setConfirming(false) : props.onClose())}
        >
          {confirming() ? 'Cancel' : 'Close'}
        </button>
        <button
          type="button"
          class="btn btn--danger btn--sm"
          aria-disabled={busy()}
          onClick={keepBack}
        >
          <Show when={props.sending !== 'reject'} fallback={<span class="spinner" />}>
            {confirming() ? 'Yes, keep it back' : 'Keep it back'}
          </Show>
        </button>
        <Show when={!confirming()}>
          <button
            type="button"
            class="btn btn--primary btn--sm"
            aria-disabled={busy()}
            onClick={() => props.onDecide('approve')}
          >
            <Show when={props.sending !== 'approve'} fallback={<span class="spinner" />}>
              Release the answer
            </Show>
          </button>
        </Show>
      </div>
    </>
  );
};

export default WorkflowReviewDecisionBar;
