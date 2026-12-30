import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createDefaultWorkflow, type WorkflowState } from 'manifest-shared';

const mockGetWorkflow = vi.fn();
const mockSaveWorkflow = vi.fn();
const toastSuccess = vi.fn();

vi.mock('@solidjs/router', () => ({
  useParams: () => ({ agentName: 'demo' }),
  useNavigate: () => vi.fn(),
  useBeforeLeave: vi.fn(),
}));

vi.mock('../../src/services/api.js', () => ({
  getWorkflow: (...args: unknown[]) => mockGetWorkflow(...args),
  saveWorkflow: (...args: unknown[]) => mockSaveWorkflow(...args),
  getWorkflowRuns: vi.fn().mockResolvedValue([]),
  testWorkflow: vi.fn(),
  getAvailableModels: vi.fn().mockResolvedValue([]),
  getProviders: vi.fn().mockResolvedValue([]),
  getCustomProviders: vi.fn().mockResolvedValue([]),
  listGuardrails: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/services/sse.js', () => ({ messagePing: () => 0 }));
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (...args: unknown[]) => toastSuccess(...args), error: vi.fn() },
}));
// The canvas measures its steps on screen, which jsdom cannot do.
vi.mock('../../src/components/workflow/WorkflowCanvas.jsx', () => ({
  default: () => <div data-testid="canvas" />,
}));
vi.mock('../../src/components/workflow/WorkflowRuns.jsx', () => ({
  default: () => <div data-testid="runs" />,
}));
vi.mock('../../src/components/workflow/WorkflowReviews.jsx', () => ({
  WorkflowReviews: (props: { agentName: string }) => (
    <div data-testid="reviews">{props.agentName}</div>
  ),
}));

import Workflow from '../../src/pages/Workflow';

const PROBLEM =
  'Its saved steps can no longer be read. Open the Workflow tab of this key and save it again.';
const LOADED = '2026-01-02T03:04:05.006Z';
const state = (over: Partial<WorkflowState> = {}): WorkflowState => ({
  enabled: false,
  saved: true,
  definition: createDefaultWorkflow(),
  issues: [],
  updated_at: LOADED,
  ...over,
});
const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

describe('Workflow page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetWorkflow.mockResolvedValue(state());
  });

  it('shows no banner for a workflow that can be read, and nothing to save', async () => {
    render(() => <Workflow />);
    await waitFor(() => expect(screen.getByTestId('canvas')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveButton().disabled).toBe(true);
  });

  // Good test: the answers held for a person are decided here, so the inbox must be on the tab.
  it('lists the held answers of the key under a saved workflow', async () => {
    render(() => <Workflow />);
    await waitFor(() => expect(screen.getByTestId('reviews').textContent).toBe('demo'));
  });

  it('shows no held answers for a key that never saved a workflow', async () => {
    mockGetWorkflow.mockResolvedValue(state({ saved: false, updated_at: null }));
    render(() => <Workflow />);
    await waitFor(() => expect(screen.getByTestId('canvas')).toBeTruthy());
    expect(screen.queryByTestId('reviews')).toBeNull();
  });

  it('says above the canvas that the saved steps cannot be read, and lets them be saved again', async () => {
    mockGetWorkflow.mockResolvedValue(state({ enabled: true, problem: PROBLEM }));
    mockSaveWorkflow.mockResolvedValue(
      state({ enabled: true, updated_at: '2026-03-04T05:06:07.008Z' }),
    );
    render(() => <Workflow />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(PROBLEM);
    expect(alert.textContent).toContain('every request of this key is refused');
    // The banner sits between the toolbar and the canvas.
    expect(alert.previousElementSibling?.classList.contains('wf-toolbar')).toBe(true);
    expect(alert.nextElementSibling).toBe(screen.getByTestId('canvas'));

    // The canvas shows the default, not what is stored: it can be saved as it is.
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Workflow saved'));
    expect(mockSaveWorkflow).toHaveBeenCalledWith('demo', createDefaultWorkflow(), true, LOADED);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveButton().disabled).toBe(true);
  });

  it('sends the date of the save it loaded, then the date of its own save', async () => {
    mockGetWorkflow.mockResolvedValue(state({ problem: PROBLEM }));
    const second = '2026-03-04T05:06:07.008Z';
    mockSaveWorkflow.mockResolvedValue(state({ problem: PROBLEM, updated_at: second }));
    render(() => <Workflow />);
    await screen.findByRole('alert');

    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().textContent).toBe('Save'));
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(2));
    expect(mockSaveWorkflow.mock.calls.map((call) => call[3])).toEqual([LOADED, second]);
  });

  it('sends no date for a workflow that was never saved', async () => {
    mockGetWorkflow.mockResolvedValue(state({ saved: false, updated_at: null, problem: PROBLEM }));
    mockSaveWorkflow.mockResolvedValue(state());
    render(() => <Workflow />);
    await screen.findByRole('alert');

    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(1));
    expect(mockSaveWorkflow.mock.calls[0][3]).toBeNull();
  });

  it('keeps the draft when the save is refused because someone saved since', async () => {
    mockGetWorkflow.mockResolvedValue(state({ problem: PROBLEM }));
    // fetchMutate showed the message of the 409 as a toast, then rejected.
    mockSaveWorkflow.mockRejectedValue(new Error('This workflow was changed since you opened it.'));
    render(() => <Workflow />);
    await screen.findByRole('alert');

    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().textContent).toBe('Save'));
    expect(toastSuccess).not.toHaveBeenCalled();
    // Still unsaved, still on the canvas, still sent with the date it was loaded with.
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(2));
    expect(mockSaveWorkflow.mock.calls[1][3]).toBe(LOADED);
  });
});
