import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detail,
  formattersMock,
  mockDecide,
  mockGet,
  mockList,
  mockRun,
  mockToast,
  mockWorkflow,
  review,
  reviewsApiMock,
  runStepsMock,
  workflowApiMock,
} from './workflow-reviews.mocks';

vi.mock('../../../src/services/api/workflow-reviews.js', () => reviewsApiMock());
vi.mock('../../../src/services/api/workflow.js', () => workflowApiMock());
vi.mock('../../../src/components/workflow/WorkflowRunSteps.jsx', () => runStepsMock());
vi.mock('../../../src/services/formatters.js', () => formattersMock());
vi.mock('../../../src/services/toast-store.js', () => ({ toast: mockToast }));

import { WorkflowReviews } from '../../../src/components/workflow/WorkflowReviews';

const mount = () => render(() => <WorkflowReviews agentName="support" />);
const section = () => screen.getByRole('region', { name: 'Held for review' });
const rows = () => Array.from(section().querySelectorAll('tbody tr'));
const headings = () =>
  Array.from(section().querySelectorAll('thead th')).map((th) => th.textContent!.trim());
const filter = (name: string) =>
  within(screen.getByRole('group', { name: 'Show the answers that are' })).getByRole('button', {
    name,
  });
const dialog = () => screen.queryByRole('dialog');

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue({ reviews: [review('a'), review('bb', { chars: 1 })], pending: 2 });
  mockWorkflow.mockResolvedValue({
    definition: { nodes: [{ id: 'check', label: 'Sure enough?' }] },
  });
  mockGet.mockImplementation((id: string) => Promise.resolve(detail(review(id))));
  mockDecide.mockResolvedValue({});
  mockRun.mockResolvedValue(null);
});

describe('WorkflowReviews', () => {
  it('lists the answers waiting for the key, with the date, the step and the size', async () => {
    mount();
    expect(within(section()).getByRole('status').textContent).toContain('Loading the held answers');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(mockList).toHaveBeenCalledWith({ status: 'pending', agentName: 'support', limit: 100 });
    expect(headings()).toEqual(['Held on', 'Step', 'Size', 'Actions']);
    const cells = Array.from(rows()[0]!.querySelectorAll('td'));
    expect(cells.map((td) => td.textContent!.trim())).toEqual([
      'time(2026-12-30T10:01:00.000Z)',
      'Sure enough?',
      '1,204 characters',
      'Review',
    ]);
    expect(cells.map((td) => td.getAttribute('data-label'))).toEqual([
      'Held on',
      'Step',
      'Size',
      null,
    ]);
    expect(rows()[1]!.textContent).toContain('1 character');
    expect(within(section()).getByText('2 waiting')).toBeDefined();
    expect(filter('Waiting').getAttribute('aria-pressed')).toBe('true');
    expect(filter('Released').getAttribute('aria-pressed')).toBe('false');
    expect(section().textContent).toContain('deleted after 7 days');
    expect(section().textContent).not.toContain('Showing the 100 latest');
  });

  it('says so when no answer is waiting, and shows no count', async () => {
    mockList.mockResolvedValue({ reviews: [], pending: 0 });
    mount();
    await waitFor(() =>
      expect(section().textContent).toContain('No answer is waiting for a review.'),
    );
    expect(section().querySelector('table')).toBeNull();
    expect(section().textContent).not.toContain('0 waiting');
  });

  it('filters by state, with the date each answer was decided on', async () => {
    mount();
    await waitFor(() => expect(rows()).toHaveLength(2));
    mockList.mockResolvedValue({
      reviews: [
        review('a', { status: 'approved', decided_at: '2026-12-30T11:00:00.000Z' }),
        review('bb', { status: 'approved' }),
      ],
      pending: 0,
    });
    fireEvent.click(filter('Released'));
    await waitFor(() => expect(headings()).toContain('Released on'));
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'approved' }));
    expect(filter('Released').getAttribute('aria-pressed')).toBe('true');
    const decided = rows().map((row) => row.querySelector('td[data-label="Released on"]'));
    expect(decided[0]!.textContent).toBe('time(2026-12-30T11:00:00.000Z)');
    expect(decided[1]!.textContent).toBe('');
    expect(within(rows()[0]!).getByRole('button').textContent).toBe('Open');

    mockList.mockResolvedValue({ reviews: [], pending: 0 });
    fireEvent.click(filter('Kept back'));
    await waitFor(() => expect(section().textContent).toContain('No answer was kept back.'));
    fireEvent.click(filter('Expired'));
    await waitFor(() => expect(section().textContent).toContain('No answer expired.'));
  });

  it('says when the list stops at the most the API gives', async () => {
    mockList.mockResolvedValue({
      reviews: Array.from({ length: 100 }, (_, i) => review(`r${i}`)),
      pending: 140,
    });
    mount();
    await waitFor(() => expect(section().textContent).toContain('Showing the 100 latest.'));
    expect(within(section()).getByText('140 waiting')).toBeDefined();
  });

  it('shows an error with a way to try again, then the list', async () => {
    mockList.mockRejectedValueOnce(new Error('boom'));
    mount();
    const alert = await within(section()).findByRole('alert');
    expect(alert.textContent).toContain('The held answers could not be loaded');
    expect(alert.textContent).not.toContain('boom');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
  });

  it('reads the list again on Refresh', async () => {
    mount();
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(section()).getByRole('button', { name: 'Refresh' }));
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('opens an answer from its row or its button, and closes it', async () => {
    mount();
    await waitFor(() => expect(rows()).toHaveLength(2));
    const button = within(rows()[0]!).getByRole('button', {
      name: 'Review the answer held on time(2026-12-30T10:01:00.000Z)',
    });
    fireEvent.click(button);
    expect(dialog()).not.toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('a');
    expect(dialog()!.textContent).toContain('by the step Sure enough?');
    await within(dialog()!).findByLabelText('The held answer');
    fireEvent.click(within(dialog()!).getByRole('button', { name: 'Close' }));
    expect(dialog()).toBeNull();

    fireEvent.click(rows()[1]!.querySelector('td')!);
    expect(mockGet).toHaveBeenLastCalledWith('bb');
    expect(dialog()).not.toBeNull();
  });

  it('closes the dialog, says so and reads the list again once a decision went through', async () => {
    mount();
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(rows()[0]!).getByRole('button'));
    const release = await within(dialog()!).findByRole('button', { name: 'Release the answer' });
    mockList.mockResolvedValue({ reviews: [review('bb')], pending: 1 });
    fireEvent.click(release);
    await waitFor(() => expect(dialog()).toBeNull());
    expect(mockDecide).toHaveBeenCalledWith('a', 'approve');
    expect(mockToast.success).toHaveBeenCalledWith('Answer released');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(within(section()).getByText('1 waiting')).toBeDefined();
  });

  it('reads the list again when the server refuses a decision, and keeps the dialog open', async () => {
    mount();
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(within(rows()[0]!).getByRole('button'));
    const release = await within(dialog()!).findByRole('button', { name: 'Release the answer' });
    mockDecide.mockRejectedValue(new Error('This answer was already released.'));
    fireEvent.click(release);
    await waitFor(() =>
      expect(dialog()!.textContent).toContain('This answer was already released.'),
    );
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(mockToast.success).not.toHaveBeenCalled();
  });
});
