import { render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRun = vi.fn();
const mockReview = vi.fn();
vi.mock('../../src/services/api/workflow.js', () => ({
  getWorkflowRunOfRequest: (...args: unknown[]) => mockRun(...args),
}));
vi.mock('../../src/services/api/workflow-reviews.js', () => ({
  getWorkflowReview: (...args: unknown[]) => mockReview(...args),
}));
vi.mock('../../src/services/formatters.js', () => ({
  formatTime: (iso: string) => `time(${iso})`,
}));

import RequestWorkflowNote, {
  requestWorkflowReason,
  requestWorkflowStatus,
  type RequestWorkflowNoteProps,
} from '../../src/components/RequestWorkflowNote';

type Request = RequestWorkflowNoteProps['request'];

const stopped: Request = {
  id: 'req-1',
  status: 'failed',
  agent_name: 'team a/b',
  error_code: 'M205',
  error_class: 'guardrail_blocked',
  error_message: 'This answer is held until a person has reviewed it.',
};
const couldNotRun: Request = {
  id: 'req-2',
  status: 'failed',
  agent_name: 'support',
  error_code: 'M206',
  error_class: 'workflow_failed',
  error_message: "This key's workflow could not run, so the request was stopped.",
};

const mount = (request: Request, answered = false) =>
  render(() => <RequestWorkflowNote request={request} answered={answered} />);
const note = () => screen.queryByTestId('drawer-workflow-note');
const reviewLine = () => screen.queryByTestId('drawer-review-state');
const runWith = (reviewId?: string) => ({ result: { outcome: 'review', reviewId } });

beforeEach(() => {
  vi.clearAllMocks();
  mockRun.mockResolvedValue(null);
});

describe('RequestWorkflowNote', () => {
  it('renders nothing for a request its workflow did not end, and asks for no run', async () => {
    mount({ id: 'req-0', status: 'failed', error_class: 'rate_limit', agent_name: 'support' });
    expect(note()).toBeNull();
    mount({ ...stopped, status: 'success' });
    expect(note()).toBeNull();
    await Promise.resolve();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('says a step stopped the answer of a request a provider answered', async () => {
    mount(stopped, true);
    expect(note()!.getAttribute('aria-label')).toBe('Stopped by the workflow');
    expect(note()!.textContent).toContain(
      "A step of this key's workflow stopped the answer. The model did answer, and was paid: its attempt below is a success.",
    );
    expect(note()!.querySelector('q')!.textContent).toBe(
      'This answer is held until a person has reviewed it.',
    );
    const link = screen.getByRole('link', { name: 'Open the Workflow tab of team a/b' });
    expect(link.getAttribute('href')).toBe('/keys/team%20a%2Fb/workflow');
    await waitFor(() => expect(mockRun).toHaveBeenCalledWith('req-1'));
    // No review keeps the answer: the request does not say it is held.
    expect(reviewLine()).toBeNull();
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('says a step stopped the request when no model was called', () => {
    mount({ ...stopped, error_message: '  ', agent_name: null });
    expect(note()!.textContent).toBe(
      "A step of this key's workflow stopped this request before a model was called.",
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says the workflow could not run, and looks for no held answer', async () => {
    mount(couldNotRun);
    expect(note()!.getAttribute('aria-label')).toBe('Workflow could not run');
    expect(note()!.textContent).toContain(
      "This key's workflow is switched on but could not run, so the request was stopped before a model was called.",
    );
    await Promise.resolve();
    expect(mockRun).not.toHaveBeenCalled();
  });

  it('shows where the review of a held answer stands', async () => {
    mockRun.mockResolvedValue(runWith('rev-1'));
    mockReview.mockResolvedValue({ status: 'pending', decided_at: null, text: 'secret answer' });
    mount(stopped, true);
    await waitFor(() => expect(reviewLine()).not.toBeNull());
    expect(mockReview).toHaveBeenCalledWith('rev-1');
    expect(reviewLine()!.textContent).toBe(
      'Held for reviewWaitingWaiting for a person to release it or keep it back.',
    );
    expect(screen.getByText('Waiting').className).toContain('request-note__state--warning');
    // The answer itself is read on the Workflow tab, never here.
    expect(note()!.textContent).not.toContain('secret answer');
  });

  it.each([
    [
      'approved',
      'Released',
      'ok',
      'Released on time(2026-12-30T10:00:00Z). The caller can read the answer.',
    ],
    [
      'rejected',
      'Kept back',
      'neutral',
      'Kept back on time(2026-12-30T10:00:00Z). The answer was deleted.',
    ],
    ['expired', 'Expired', 'neutral', 'Nobody decided in 7 days. The answer was deleted.'],
  ])('says a held answer was %s', async (status, label, tone, sentence) => {
    mockRun.mockResolvedValue(runWith('rev-1'));
    mockReview.mockResolvedValue({
      status,
      decided_at: status === 'expired' ? null : '2026-12-30T10:00:00Z',
    });
    mount(stopped, true);
    await waitFor(() => expect(reviewLine()).not.toBeNull());
    expect(screen.getByText(label).className).toContain(`request-note__state--${tone}`);
    expect(reviewLine()!.textContent).toBe(`Held for review${label}${sentence}`);
  });

  it('still says the answer was held when its review is gone', async () => {
    mockRun.mockResolvedValue(runWith('rev-old'));
    mockReview.mockRejectedValue(new Error('Review not found'));
    mount(stopped, true);
    await waitFor(() => expect(reviewLine()).not.toBeNull());
    expect(reviewLine()!.textContent).toBe('Held for reviewIts review is no longer kept.');
  });

  it('says nothing of a review when the run cannot be read', async () => {
    mockRun.mockRejectedValue(new Error('boom'));
    mount(stopped, true);
    await waitFor(() => expect(mockRun).toHaveBeenCalled());
    await Promise.resolve();
    expect(reviewLine()).toBeNull();
    expect(note()).not.toBeNull();
  });
});

describe('requestWorkflowStatus and requestWorkflowReason', () => {
  it('name what the workflow did to a failed request', () => {
    expect(requestWorkflowStatus(stopped)).toBe('Stopped by the workflow');
    expect(requestWorkflowStatus(couldNotRun)).toBe('Workflow could not run');
    expect(requestWorkflowReason(stopped)).toBe(
      "A step of this key's workflow stopped this request before a model was called.",
    );
    expect(requestWorkflowReason(couldNotRun)).toMatch(/could not run/);
  });

  it('answer null for any other request', () => {
    expect(requestWorkflowStatus({ status: 'failed', error_class: 'timeout' })).toBeNull();
    expect(requestWorkflowStatus({ ...stopped, status: 'success' })).toBeNull();
    expect(requestWorkflowReason({ status: 'failed' })).toBeNull();
  });
});
