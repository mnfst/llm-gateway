import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowReviewSummary } from 'manifest-shared';
import {
  deferred,
  detail,
  formattersMock,
  mockDecide,
  mockGet,
  mockRun,
  review,
  reviewsApiMock,
  runStepsMock,
  workflowApiMock,
} from './workflow-reviews.mocks';

vi.mock('../../../src/services/api/workflow-reviews.js', () => reviewsApiMock());
vi.mock('../../../src/services/api/workflow.js', () => workflowApiMock());
vi.mock('../../../src/components/workflow/WorkflowRunSteps.jsx', () => runStepsMock());
vi.mock('../../../src/services/formatters.js', () => formattersMock());

import WorkflowReviewDialog from '../../../src/components/workflow/WorkflowReviewDialog';

const onClose = vi.fn();
const onDecided = vi.fn();
const onStale = vi.fn();
const waiting = review('a');
const mount = (summary: WorkflowReviewSummary = waiting) =>
  render(() => (
    <WorkflowReviewDialog
      review={summary}
      stepName="Sure enough?"
      onClose={onClose}
      onDecided={onDecided}
      onStale={onStale}
    />
  ));
const dialog = () => screen.getByRole('dialog');
const button = (name: string) => screen.queryByRole('button', { name });
const answer = () => screen.findByLabelText('The held answer');

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue(detail(waiting));
  mockDecide.mockResolvedValue({});
  mockRun.mockResolvedValue(null);
});

describe('WorkflowReviewDialog', () => {
  it('shows the answer as plain text, never as markup, with the steps of its request', async () => {
    mount();
    expect(dialog().classList.contains('wf-review-dialog')).toBe(true);
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Held answer' })).toBeDefined();
    expect(dialog().textContent).toContain(
      'Held on time(2026-12-30T10:01:00.000Z) by the step Sure enough?. 1,204 characters.',
    );
    expect(screen.getByRole('status').textContent).toContain('Loading the answer');
    expect(button('Release the answer')).toBeNull();
    const text = await answer();
    expect(text.tagName).toBe('PRE');
    expect(text.textContent).toBe('First line\nSecond <b>line</b>');
    expect(text.querySelector('b')).toBeNull();
    expect(text.getAttribute('tabindex')).toBe('0');
    expect(screen.getByTestId('run-steps').textContent).toBe('req-a');
    expect(dialog().textContent).toContain('Waiting for a person to release it or keep it back.');
  });

  it('names the step as the run of the request did, when it has it', async () => {
    const stepOf = (nodeId: string, label: string) => ({ result: { steps: [{ nodeId, label }] } });
    mockRun.mockResolvedValueOnce(stepOf('check', 'Answer gives advice?'));
    mount();
    await waitFor(() =>
      expect(dialog().textContent).toContain('by the step Answer gives advice?. 1,204'),
    );
    expect(mockRun).toHaveBeenCalledWith('req-a');
  });

  it.each([
    ['has no such step', () => mockRun.mockResolvedValueOnce({ result: { steps: [] } })],
    [
      'has no name for it',
      () => mockRun.mockResolvedValueOnce({ result: { steps: [{ nodeId: 'check', label: '' }] } }),
    ],
    ['cannot be read', () => mockRun.mockRejectedValueOnce(new Error('down'))],
  ])('keeps the name of the list when the run %s', async (_case, arrange) => {
    arrange();
    mount();
    await answer();
    expect(dialog().textContent).toContain('by the step Sure enough?.');
  });

  it('says in one line what releasing does, with the id the caller reads', async () => {
    mount();
    await answer();
    const how = dialog().querySelector('.wf-review__how')!;
    expect(how.textContent).toBe(
      'Releasing sends nothing to the caller. It reads the answer at GET /v1/reviews/a with the same key. The id came in the X-Manifest-Workflow-Review response header.',
    );
  });

  it('releases the answer', async () => {
    mount();
    await answer();
    fireEvent.click(button('Release the answer')!);
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith('Answer released'));
    expect(mockDecide).toHaveBeenCalledWith('a', 'approve');
    expect(onStale).not.toHaveBeenCalled();
  });

  it('asks once more before it keeps an answer back, and lets the person change their mind', async () => {
    mount();
    await answer();
    fireEvent.click(button('Keep it back')!);
    expect(mockDecide).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      'Keep this answer back? It is deleted for good and the caller never gets it.',
    );
    expect(button('Release the answer')).toBeNull();
    fireEvent.click(button('Cancel')!);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(button('Release the answer')).not.toBeNull();

    fireEvent.click(button('Keep it back')!);
    fireEvent.click(button('Yes, keep it back')!);
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith('Answer kept back'));
    expect(mockDecide).toHaveBeenCalledWith('a', 'reject');
  });

  it('sends one decision at a time', async () => {
    const sent = deferred<unknown>();
    mockDecide.mockReturnValue(sent.promise);
    mount();
    await answer();
    const release = button('Release the answer')!;
    fireEvent.click(release);
    expect(release.getAttribute('aria-disabled')).toBe('true');
    expect(release.querySelector('.spinner')).not.toBeNull();
    expect(button('Keep it back')!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(release);
    fireEvent.click(button('Keep it back')!);
    fireEvent.click(button('Yes, keep it back')!);
    expect(mockDecide).toHaveBeenCalledTimes(1);
    sent.resolve({});
    await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
  });

  it('shows a spinner on the button that keeps the answer back while it is sent', async () => {
    mockDecide.mockReturnValue(deferred<unknown>().promise);
    mount();
    await answer();
    fireEvent.click(button('Keep it back')!);
    const confirm = button('Yes, keep it back')!;
    fireEvent.click(confirm);
    expect(confirm.querySelector('.spinner')).not.toBeNull();
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
  });

  it('shows what the server says when someone already decided, and reads the review again', async () => {
    mockDecide.mockRejectedValue(new Error('This answer was already released.'));
    mount();
    await answer();
    mockGet.mockResolvedValue(
      detail({ ...waiting, status: 'approved', decided_at: '2026-12-30T12:00:00.000Z' }),
    );
    fireEvent.click(button('Release the answer')!);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('This answer was already released.'),
    );
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onDecided).not.toHaveBeenCalled();
    await waitFor(() => expect(button('Release the answer')).toBeNull());
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(dialog().textContent).toContain(
      'Released on time(2026-12-30T12:00:00.000Z). The caller can read the answer.',
    );
    expect(button('Keep it back')).toBeNull();
    fireEvent.click(button('Close')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the decision possible when the server could not be reached', async () => {
    mockDecide.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    mount();
    await answer();
    fireEvent.click(button('Release the answer')!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Failed to fetch'));
    expect(onStale).not.toHaveBeenCalled();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(button('Release the answer')!.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(button('Release the answer')!);
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('has its own words for a failure that says nothing', async () => {
    mockDecide.mockRejectedValue('nope');
    mount();
    await answer();
    fireEvent.click(button('Release the answer')!);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('The decision could not be saved'),
    );
  });

  it('offers no decision on an answer that was decided, and says it is no longer kept', async () => {
    const kept = review('a', {
      status: 'rejected',
      decided_at: '2026-12-30T12:00:00.000Z',
      request_id: null,
    });
    mockGet.mockResolvedValue(detail(kept, null));
    mount(kept);
    await waitFor(() => expect(dialog().textContent).toContain('The answer is no longer kept.'));
    expect(dialog().textContent).toContain('Kept back on time(2026-12-30T12:00:00.000Z).');
    expect(screen.queryByLabelText('The held answer')).toBeNull();
    expect(screen.queryByTestId('run-steps')).toBeNull();
    expect(mockRun).not.toHaveBeenCalled();
    expect(button('Release the answer')).toBeNull();
    expect(button('Keep it back')).toBeNull();
    expect(dialog().querySelector('.wf-review__how')).toBeNull();
  });

  it('says when the answer could not be loaded, and tries again', async () => {
    mockGet.mockRejectedValueOnce(new Error('gone'));
    mount();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The answer could not be loaded.');
    expect(button('Release the answer')).toBeNull();
    fireEvent.click(button('Try again')!);
    expect((await answer()).textContent).toContain('First line');
    expect(button('Release the answer')).not.toBeNull();
  });

  it('closes on Close and on Escape', async () => {
    mount();
    await answer();
    fireEvent.click(button('Close')!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
