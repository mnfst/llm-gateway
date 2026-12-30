import { createRoot, createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowReviewList, WorkflowReviewSummary } from 'manifest-shared';

const mockList = vi.fn();
const mockWorkflow = vi.fn();
vi.mock('../../src/services/api/workflow-reviews.js', () => ({
  listWorkflowReviews: (...args: unknown[]) => mockList(...args),
}));
vi.mock('../../src/services/api/workflow.js', () => ({
  getWorkflow: (...args: unknown[]) => mockWorkflow(...args),
}));

import { createReviewInbox, REVIEW_LIST_LIMIT } from '../../src/services/workflow-review-inbox';

const review = (id: string, over: Partial<WorkflowReviewSummary> = {}): WorkflowReviewSummary => ({
  id,
  agent_name: 'support',
  request_id: 'req-1',
  node_id: 'check',
  status: 'pending',
  chars: 12,
  created_at: '2026-12-30T10:00:00.000Z',
  decided_at: null,
  ...over,
});
const list = (ids: string[], pending = ids.length): WorkflowReviewList => ({
  reviews: ids.map((id) => review(id)),
  pending,
});
const workflow = (nodes: { id: string; label: string }[]) => ({ definition: { nodes } });

/** A promise the test settles itself, to order the answers of two reads. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

let dispose: () => void = () => undefined;
function mount(initial = 'support') {
  const [name, setName] = createSignal(initial);
  const inbox = createRoot((d) => {
    dispose = d;
    return createReviewInbox(name);
  });
  return { inbox, setName };
}
const show = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue(list(['a', 'b']));
  mockWorkflow.mockResolvedValue(workflow([{ id: 'check', label: 'Sure enough?' }]));
});
afterEach(() => {
  dispose();
  show('visible');
});

describe('createReviewInbox', () => {
  it('reads the answers waiting for the key, and how many wait', async () => {
    const { inbox } = mount();
    expect(inbox.filter()).toBe('pending');
    expect(inbox.loading()).toBe(true);
    expect(inbox.reviews()).toBeUndefined();
    await settle();
    expect(mockList).toHaveBeenCalledWith({
      status: 'pending',
      agentName: 'support',
      limit: REVIEW_LIST_LIMIT,
    });
    expect(inbox.reviews()!.map((r) => r.id)).toEqual(['a', 'b']);
    expect(inbox.pending()).toBe(2);
    expect(inbox.loading()).toBe(false);
    expect(inbox.failed()).toBe(false);
  });

  it('says it failed when there is no list to keep, and recovers on a refresh', async () => {
    mockList.mockRejectedValueOnce(new Error('down'));
    const { inbox } = mount();
    await settle();
    expect(inbox.failed()).toBe(true);
    expect(inbox.loading()).toBe(false);
    await inbox.refresh();
    expect(inbox.failed()).toBe(false);
    expect(inbox.reviews()).toHaveLength(2);
  });

  it('keeps the list on screen when a later read fails', async () => {
    const { inbox } = mount();
    await settle();
    mockList.mockRejectedValueOnce(new Error('down'));
    await inbox.refresh();
    expect(inbox.failed()).toBe(false);
    expect(inbox.reviews()).toHaveLength(2);
  });

  it('reads again under another filter, and shows no list of the former one meanwhile', async () => {
    const { inbox } = mount();
    await settle();
    mockList.mockResolvedValue(list(['c'], 2));
    inbox.setFilter('approved');
    expect(inbox.reviews()).toBeUndefined();
    expect(inbox.loading()).toBe(true);
    await settle();
    expect(mockList).toHaveBeenLastCalledWith({
      status: 'approved',
      agentName: 'support',
      limit: REVIEW_LIST_LIMIT,
    });
    expect(inbox.reviews()!.map((r) => r.id)).toEqual(['c']);
    expect(inbox.pending()).toBe(2);
  });

  it('never lets the answer of an older read replace a newer one', async () => {
    const slow = deferred<WorkflowReviewList>();
    const lost = deferred<WorkflowReviewList>();
    mockList.mockReturnValueOnce(slow.promise).mockReturnValueOnce(lost.promise);
    const { inbox } = mount();
    inbox.setFilter('rejected');
    await settle();
    mockList.mockResolvedValue(list(['new']));
    inbox.setFilter('expired');
    await settle();
    slow.resolve(list(['old']));
    lost.reject(new Error('late'));
    await settle();
    expect(inbox.reviews()!.map((r) => r.id)).toEqual(['new']);
    expect(inbox.failed()).toBe(false);
  });

  it('reads again for another key, with the names of its own steps', async () => {
    const { inbox, setName } = mount();
    await settle();
    expect(inbox.stepName('check')).toBe('Sure enough?');
    mockWorkflow.mockResolvedValue(workflow([{ id: 'check', label: 'Legal check' }]));
    setName('billing');
    expect(inbox.stepName('check')).toBe('check');
    await settle();
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ agentName: 'billing' }));
    expect(mockWorkflow).toHaveBeenLastCalledWith('billing');
    expect(inbox.stepName('check')).toBe('Legal check');
  });

  it('names a step by its id when the workflow no longer has it, has no name for it or cannot be read', async () => {
    mockWorkflow.mockResolvedValue(workflow([{ id: 'blank', label: '' }]));
    const { inbox, setName } = mount();
    await settle();
    expect(inbox.stepName('gone')).toBe('gone');
    expect(inbox.stepName('blank')).toBe('blank');
    mockWorkflow.mockRejectedValue(new Error('no workflow'));
    setName('billing');
    await settle();
    expect(inbox.stepName('check')).toBe('check');
  });

  it('drops the steps of a key that is no longer the one shown', async () => {
    const first = deferred<unknown>();
    mockWorkflow.mockReturnValueOnce(first.promise);
    const { inbox, setName } = mount();
    mockWorkflow.mockResolvedValue(workflow([]));
    setName('billing');
    await settle();
    first.resolve(workflow([{ id: 'check', label: 'Of the first key' }]));
    await settle();
    expect(inbox.stepName('check')).toBe('check');
  });

  it('reads the list again when the page comes back to the front, until it is disposed', async () => {
    mount();
    await settle();
    expect(mockList).toHaveBeenCalledTimes(1);
    show('hidden');
    expect(mockList).toHaveBeenCalledTimes(1);
    show('visible');
    expect(mockList).toHaveBeenCalledTimes(2);
    dispose();
    show('visible');
    expect(mockList).toHaveBeenCalledTimes(2);
  });
});
