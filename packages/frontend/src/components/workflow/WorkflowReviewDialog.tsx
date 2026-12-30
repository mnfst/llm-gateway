import {
  createResource,
  createSignal,
  Match,
  Show,
  Switch,
  type Component,
  type Resource,
} from 'solid-js';
import type {
  WorkflowReviewDecision,
  WorkflowReviewDetail,
  WorkflowReviewSummary,
} from 'manifest-shared';
import { isNetworkFailure } from '../../services/api/core.js';
import { decideWorkflowReview, getWorkflowReview } from '../../services/api/workflow-reviews.js';
import { getWorkflowRunOfRequest } from '../../services/api/workflow.js';
import { formatTime } from '../../services/formatters.js';
import {
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_TONES,
  reviewSize,
  reviewStateSentence,
} from '../../services/workflow-review-display.js';
import GuardrailDialog from '../guardrails/GuardrailDialog.jsx';
import WorkflowReviewDecisionBar, { ReleaseNote } from './WorkflowReviewDecision.jsx';
import WorkflowRunSteps from './WorkflowRunSteps.jsx';

interface DialogProps {
  /** The review as the list has it. The dialog reads it again, with its answer. */
  review: WorkflowReviewSummary;
  /** The name the key's workflow has for the step today, or its id. */
  stepName: string;
  onClose: () => void;
  /** A decision went through, with the sentence that says which. */
  onDecided: (message: string) => void;
  /** The review is not what the list says (someone else decided): the list is read again. */
  onStale: () => void;
}

const DECIDED: Record<WorkflowReviewDecision, string> = {
  approve: 'Answer released',
  reject: 'Answer kept back',
};

/** The review once read, also while it is read again. Reading an errored resource throws. */
const loadedOf = (detail: Resource<WorkflowReviewDetail>) =>
  detail.state === 'ready' || detail.state === 'refreshing' ? detail.latest : undefined;

/**
 * The answer as the caller would have got it. Plain text in a text node: it is
 * what a model wrote, so it is never read as HTML or as markdown.
 */
const ReviewAnswer: Component<{ detail: Resource<WorkflowReviewDetail>; onRetry: () => void }> = (
  props,
) => (
  <Switch>
    <Match when={props.detail.state === 'errored'}>
      <div class="wf-review__gone" role="alert">
        The answer could not be loaded.{' '}
        <button type="button" class="btn btn--outline btn--sm" onClick={props.onRetry}>
          Try again
        </button>
      </div>
    </Match>
    <Match when={!loadedOf(props.detail)}>
      <p class="wf-review__gone" role="status">
        Loading the answer...
      </p>
    </Match>
    <Match when={loadedOf(props.detail)!.text === null}>
      <p class="wf-review__gone">The answer is no longer kept.</p>
    </Match>
    <Match when={true}>
      {/* Focusable, so the keyboard can scroll a long answer. */}
      <pre class="wf-review__text" tabindex="0" aria-label="The held answer">
        {loadedOf(props.detail)!.text}
      </pre>
    </Match>
  </Switch>
);

/** The footer of an answer nobody can decide on: decided, expired, or not read yet. */
const CloseFooter: Component<{ onClose: () => void }> = (props) => (
  <div class="confirm-modal__footer">
    <button type="button" class="btn btn--outline btn--sm" onClick={props.onClose}>
      Close
    </button>
  </div>
);

/**
 * Sends a decision, one at a time. What the server refuses is kept as a
 * sentence to show, and `onRefused` is told when the server did answer: the
 * review is then no longer what the dialog shows.
 */
function createDecision(props: DialogProps, onRefused: () => void) {
  const [sending, setSending] = createSignal<WorkflowReviewDecision | null>(null);
  const [refusal, setRefusal] = createSignal<string | null>(null);

  const decide = async (decision: WorkflowReviewDecision) => {
    if (sending()) return;
    setSending(decision);
    setRefusal(null);
    try {
      await decideWorkflowReview(props.review.id, decision);
      props.onDecided(DECIDED[decision]);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : 'The decision could not be saved');
      setSending(null);
      if (!isNetworkFailure(error)) onRefused();
    }
  };
  return { sending, refusal, decide };
}

/**
 * The name of the step that held the answer. The run of the request has the
 * name it had then, which still stands after the workflow was changed; until
 * it is read, and without it, the name the list has.
 */
function createHeldBy(props: DialogProps) {
  const [name, setName] = createSignal(props.stepName);
  const { request_id: requestId, node_id: nodeId } = props.review;
  if (requestId) {
    getWorkflowRunOfRequest(requestId).then(
      (run) => {
        const label = run?.result.steps.find((step) => step.nodeId === nodeId)?.label;
        if (label) setName(label);
      },
      () => undefined,
    );
  }
  return name;
}

/** The steps of the request the answer belongs to, named as the key names them. */
const ReviewSteps: Component<{ review: DialogProps['review'] }> = (props) => (
  <Show when={props.review.request_id}>
    {(id) => <WorkflowRunSteps requestId={id()} agentName={props.review.agent_name} />}
  </Show>
);

/**
 * One held answer, opened: its text, the steps of its request (which step held
 * it, and what its decision model said), and for one that still waits the two
 * decisions. A refusal of the server is shown here, and the review read again.
 */
const WorkflowReviewDialog: Component<DialogProps> = (props) => {
  // The dialog is mounted for one review and never switches.
  const summary = props.review;
  const [detail, { refetch }] = createResource(() => getWorkflowReview(summary.id));
  const current = () => loadedOf(detail) ?? summary;
  const heldBy = createHeldBy(props);
  // Decided on only once it is read again: the list may be behind.
  const waiting = () => loadedOf(detail)?.status === 'pending';
  const { sending, refusal, decide } = createDecision(props, () => {
    props.onStale();
    void refetch();
  });

  return (
    <GuardrailDialog
      titleId="wf-review-title"
      title="Held answer"
      description={`Held on ${formatTime(summary.created_at)} by the step ${heldBy()}. ${reviewSize(summary.chars)}.`}
      class="wf-review-dialog"
      onClose={props.onClose}
    >
      <p class="wf-review__state">
        <span class={`status-badge wf-review-badge--${REVIEW_STATUS_TONES[current().status]}`}>
          {REVIEW_STATUS_LABELS[current().status]}
        </span>
        <span>{reviewStateSentence(current())}</span>
      </p>
      <ReviewAnswer detail={detail} onRetry={() => void refetch()} />
      <ReviewSteps review={summary} />
      <Show when={waiting()}>
        <ReleaseNote reviewId={summary.id} />
      </Show>
      <div class="wf-review__decide">
        <Show when={refusal()}>
          <div class="guardrail-dialog__alert" role="alert">
            {refusal()}
          </div>
        </Show>
        <Show when={waiting()} fallback={<CloseFooter onClose={props.onClose} />}>
          <WorkflowReviewDecisionBar
            sending={sending()}
            onDecide={(decision) => void decide(decision)}
            onClose={props.onClose}
          />
        </Show>
      </div>
    </GuardrailDialog>
  );
};

export default WorkflowReviewDialog;
