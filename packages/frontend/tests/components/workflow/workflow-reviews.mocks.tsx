import { vi } from 'vitest';
import type { WorkflowReviewDetail, WorkflowReviewSummary } from 'manifest-shared';

/** What the tests of the review inbox share: the API mocks and the data they answer with. */
export const mockList = vi.fn();
export const mockGet = vi.fn();
export const mockDecide = vi.fn();
export const mockWorkflow = vi.fn();
export const mockRun = vi.fn();
export const mockToast = { success: vi.fn(), error: vi.fn() };

export const reviewsApiMock = () => ({
  listWorkflowReviews: (...args: unknown[]) => mockList(...args),
  getWorkflowReview: (...args: unknown[]) => mockGet(...args),
  decideWorkflowReview: (...args: unknown[]) => mockDecide(...args),
});
export const workflowApiMock = () => ({
  getWorkflow: (...args: unknown[]) => mockWorkflow(...args),
  getWorkflowRunOfRequest: (...args: unknown[]) => mockRun(...args),
});
/** The step list of a request, replaced by a marker that says which request it was given. */
export const runStepsMock = () => ({
  default: (props: { requestId: string }) => <div data-testid="run-steps">{props.requestId}</div>,
});
export const formattersMock = () => ({ formatTime: (iso: string) => `time(${iso})` });

export const review = (
  id: string,
  over: Partial<WorkflowReviewSummary> = {},
): WorkflowReviewSummary => ({
  id,
  agent_name: 'support',
  request_id: `req-${id}`,
  node_id: 'check',
  status: 'pending',
  chars: 1204,
  created_at: `2026-12-30T10:0${id.length}:00.000Z`,
  decided_at: null,
  ...over,
});

export const detail = (
  summary: WorkflowReviewSummary,
  text: string | null = 'First line\nSecond <b>line</b>',
): WorkflowReviewDetail => ({ ...summary, text });

/** A promise the test settles itself. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
