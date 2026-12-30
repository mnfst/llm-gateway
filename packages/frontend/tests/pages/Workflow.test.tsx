import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createDefaultWorkflow, type WorkflowState } from 'manifest-shared';
import { available, modelRoute, tierRow } from '../services/workflow-route.fixtures';
import { resetRouting, routeToast, routing } from '../services/workflow-routes.mocks';

const mockGetWorkflow = vi.fn();
const mockSaveWorkflow = vi.fn();
const mockResetWorkflow = vi.fn();

vi.mock('@solidjs/router', () => ({
  useParams: () => ({ agentName: 'demo' }),
  useNavigate: () => vi.fn(),
  useBeforeLeave: vi.fn(),
  A: (props: { href: string; children?: unknown }) => (
    <a href={props.href}>{props.children as never}</a>
  ),
}));
vi.mock('../../src/services/api.js', async () => ({
  ...(await import('../services/workflow-routes.mocks')).routingApiMock(),
  getWorkflow: (...args: unknown[]) => mockGetWorkflow(...args),
  saveWorkflow: (...args: unknown[]) => mockSaveWorkflow(...args),
  resetWorkflow: (...args: unknown[]) => mockResetWorkflow(...args),
  getWorkflowRuns: vi.fn().mockResolvedValue([]),
  testWorkflow: vi.fn(),
  listGuardrails: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/services/api/header-tiers.js', async () =>
  (await import('../services/workflow-routes.mocks')).headerTiersApiMock(),
);
vi.mock('../../src/services/sse.js', async () =>
  (await import('../services/workflow-routes.mocks')).sseMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('../services/workflow-routes.mocks')).routeToastMock(),
);
vi.mock('../../src/components/workflow/WorkflowRuns.jsx', () => ({
  default: () => <div data-testid="runs" />,
}));
vi.mock('../../src/components/workflow/WorkflowReviews.jsx', () => ({
  WorkflowReviews: (props: { agentName: string }) => (
    <div data-testid="reviews">{props.agentName}</div>
  ),
}));

import Workflow from '../../src/pages/Workflow';

const PROBLEM = 'Its saved steps can no longer be read.';
const LOADED = '2026-01-02T03:04:05.006Z';
const state = (over: Partial<WorkflowState> = {}): WorkflowState => ({
  saved: true,
  definition: createDefaultWorkflow(),
  issues: [],
  updated_at: LOADED,
  ...over,
});
const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
/** Renders the page and waits for the steps and the routes of the key. */
const mount = async () => {
  render(() => <Workflow />);
  await screen.findByRole('button', { name: /^Model step: Default/ });
};

beforeEach(() => {
  resetRouting();
  mockGetWorkflow.mockResolvedValue(state());
});
afterEach(cleanup);

describe('Routing page', () => {
  it('shows the steps of the key with nothing to save, and no banner', async () => {
    await mount();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText('Saved: every request of this key follows these steps.')).toBeDefined();
    expect(mockGetWorkflow).toHaveBeenCalledTimes(1);
    expect(mockGetWorkflow.mock.calls[0]![0]).toBe('demo');
    expect(routing.tiers).toHaveBeenCalledExactlyOnceWith('demo');
  });

  it('lists the held answers of a key that saved its steps, and none before', async () => {
    await mount();
    expect(screen.getByTestId('reviews').textContent).toBe('demo');
    cleanup();
    mockGetWorkflow.mockResolvedValue(state({ saved: false, updated_at: null }));
    await mount();
    expect(screen.queryByTestId('reviews')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  it('says above the canvas that the saved steps cannot run, and lets them be saved again', async () => {
    mockGetWorkflow.mockResolvedValue(state({ problem: PROBLEM }));
    mockSaveWorkflow.mockResolvedValue(state({ updated_at: '2026-03-04T05:06:07.008Z' }));
    await mount();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(PROBLEM);
    expect(alert.textContent).toContain('every request of this key is refused');
    expect(alert.previousElementSibling?.classList.contains('wf-toolbar')).toBe(true);

    // The canvas shows the default, not what is stored: it can be saved as it is.
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(routeToast.success).toHaveBeenCalledWith('Routing saved'));
    expect(mockSaveWorkflow).toHaveBeenCalledExactlyOnceWith(
      'demo',
      createDefaultWorkflow(),
      LOADED,
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveButton().disabled).toBe(true);
  });

  it('sends the date of the save it loaded, then the date of its own save', async () => {
    mockGetWorkflow.mockResolvedValue(state({ problem: PROBLEM }));
    const second = '2026-03-04T05:06:07.008Z';
    mockSaveWorkflow.mockResolvedValue(state({ problem: PROBLEM, updated_at: second }));
    await mount();
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().textContent).toBe('Save'));
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(2));
    expect(mockSaveWorkflow.mock.calls.map((call) => call[2])).toEqual([LOADED, second]);
  });

  it('sends no date for steps that were never saved', async () => {
    mockGetWorkflow.mockResolvedValue(state({ saved: false, updated_at: null, problem: PROBLEM }));
    mockSaveWorkflow.mockResolvedValue(state());
    await mount();
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(1));
    expect(mockSaveWorkflow.mock.calls[0]![2]).toBeNull();
  });

  it('keeps the draft when the save is refused because someone saved since', async () => {
    mockGetWorkflow.mockResolvedValue(state({ problem: PROBLEM }));
    // fetchMutate showed the message of the 409 as a toast, then rejected.
    mockSaveWorkflow.mockRejectedValue(
      new Error('These steps were changed since you opened them.'),
    );
    await mount();
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(saveButton().textContent).toBe('Save'));
    expect(routeToast.success).not.toHaveBeenCalled();
    // Still unsaved, still on the canvas, still sent with the date it was loaded with.
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(saveButton().disabled).toBe(false);
    fireEvent.click(saveButton());
    await waitFor(() => expect(mockSaveWorkflow).toHaveBeenCalledTimes(2));
    expect(mockSaveWorkflow.mock.calls[1]![2]).toBe(LOADED);
  });

  it('resets the routing of the key once confirmed, and shows what the key is left with', async () => {
    mockResetWorkflow.mockResolvedValue(state({ saved: false, updated_at: null }));
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(mockResetWorkflow).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog', { name: 'Reset the routing of this key?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(routeToast.success).toHaveBeenCalledWith('Routing reset'));
    expect(mockResetWorkflow).toHaveBeenCalledExactlyOnceWith('demo');
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(
      screen.getByText('Nothing saved yet: this is how the requests of this key are routed today.'),
    ).toBeDefined();
  });
});

describe('Routing page: the model of the default route', () => {
  /** What an outside check presses to change the model of a key. */
  const MODEL_BUTTON = /(add|select|choose|change|pick).*model/i;
  // The picker has a search box once the key can pick among more than five models.
  const models = [
    available('gpt-x', 'openai', { display_name: 'GPT X' }),
    available('gpt-next', 'openai', { display_name: 'GPT Next' }),
    ...['a', 'b', 'c', 'd'].map((letter) => available(`gpt-${letter}`)),
  ];

  // Good test: this is the path the key-feature checks take from outside the repository.
  it('is changed from the first model button of the page, and applies at once', async () => {
    routing.models.mockResolvedValue(models);
    // The picker asks the providers for their models again, once a day.
    routing.refreshModels.mockResolvedValue(undefined);
    routing.overrideTier.mockResolvedValue(tierRow({ override_route: modelRoute('gpt-next') }));
    await mount();
    await screen.findByText('GPT X');
    fireEvent.click(screen.getAllByRole('button', { name: MODEL_BUTTON })[0]!);
    await screen.findByRole('dialog');
    expect(await screen.findByPlaceholderText(/^Search models/)).toBeDefined();
    fireEvent.click(await screen.findByText('GPT Next'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(routing.overrideTier).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'default',
      'gpt-next',
      'openai',
      'api_key',
      undefined,
    );
    // The model shows on the page, and nothing waits for Save: the next request uses it.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Model step: Default, GPT Next/ })).toBeDefined(),
    );
    expect(routeToast.success).toHaveBeenCalledWith('Routing updated');
    expect(saveButton().disabled).toBe(true);
    expect(mockSaveWorkflow).not.toHaveBeenCalled();
  });
});
