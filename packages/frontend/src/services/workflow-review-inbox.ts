import { createEffect, createSignal, on, onCleanup } from 'solid-js';
import type { WorkflowReviewStatus, WorkflowReviewSummary } from 'manifest-shared';
import { listWorkflowReviews } from './api/workflow-reviews.js';
import { getWorkflow } from './api/workflow.js';

/** The most reviews one read of the list returns: what the API gives at most. */
export const REVIEW_LIST_LIMIT = 100;

interface Loaded {
  /** The key and the filter the list was read for. */
  query: string;
  reviews: WorkflowReviewSummary[];
}

/**
 * A review names its step by id: the key's workflow says what the step is
 * called. Answers the name of a step, or its id when the workflow no longer
 * has it.
 */
function createStepNames(agentName: () => string) {
  const [names, setNames] = createSignal<Record<string, string>>({});
  createEffect(
    on(agentName, (name) => {
      setNames({});
      getWorkflow(name).then(
        (state) => {
          if (name !== agentName()) return;
          setNames(Object.fromEntries(state.definition.nodes.map((n) => [n.id, n.label])));
        },
        () => undefined,
      );
    }),
  );
  return (nodeId: string) => names()[nodeId] || nodeId;
}

/** Runs `read` each time the page comes back to the front, until the owner is disposed. */
function onPageVisible(read: () => void) {
  const onVisible = () => {
    if (document.visibilityState === 'visible') read();
  };
  document.addEventListener('visibilitychange', onVisible);
  onCleanup(() => document.removeEventListener('visibilitychange', onVisible));
}

/**
 * The list of one key under one filter, and the count of the answers waiting.
 * Each read has a number: the answer of an older one never replaces a newer one.
 */
function createReviewList(filter: () => WorkflowReviewStatus, agentName: () => string) {
  const [loaded, setLoaded] = createSignal<Loaded>();
  const [failed, setFailed] = createSignal(false);
  const [pending, setPending] = createSignal(0);
  let reads = 0;
  const query = () => `${filter()} ${agentName()}`;

  const load = () => {
    const read = ++reads;
    const asked = query();
    const filtered = { status: filter(), agentName: agentName(), limit: REVIEW_LIST_LIMIT };
    return listWorkflowReviews(filtered).then(
      (list) => {
        if (read !== reads) return;
        setLoaded({ query: asked, reviews: list.reviews });
        setPending(list.pending);
        setFailed(false);
      },
      () => {
        if (read === reads) setFailed(true);
      },
    );
  };

  createEffect(
    on(query, () => {
      setFailed(false);
      void load();
    }),
  );

  /** The list of the current key and filter, or undefined until it is read. */
  const reviews = () => (loaded()?.query === query() ? loaded()!.reviews : undefined);
  return { reviews, pending, failed, load };
}

/**
 * The answers of one key that a step held for a person: the list under one
 * filter, the count of the ones waiting, and the names of the key's steps.
 * Read again when the key or the filter changes, when asked to, and when the
 * page comes back to the front, since a review is decided by anyone of the
 * account and expires by itself.
 */
export function createReviewInbox(agentName: () => string) {
  const [filter, setFilter] = createSignal<WorkflowReviewStatus>('pending');
  const list = createReviewList(filter, agentName);
  const stepName = createStepNames(agentName);
  onPageVisible(() => void list.load());

  return {
    filter,
    setFilter,
    reviews: list.reviews,
    /** The answers waiting for this key, whatever the filter. */
    pending: list.pending,
    /** The list could not be read, and there is none on screen to keep. */
    failed: () => list.failed() && list.reviews() === undefined,
    loading: () => !list.failed() && list.reviews() === undefined,
    /** The name of a step, or its id when the workflow no longer has it. */
    stepName,
    refresh: list.load,
  };
}

export type ReviewInbox = ReturnType<typeof createReviewInbox>;
