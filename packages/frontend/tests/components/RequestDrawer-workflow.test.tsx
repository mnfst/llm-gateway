import { render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockDetails = vi.fn();
const mockRun = vi.fn();
const mockReview = vi.fn();
vi.mock('../../src/services/api/messages.js', () => ({
  getMessageDetails: (...args: unknown[]) => mockDetails(...args),
}));
vi.mock('../../src/services/api/workflow.js', () => ({
  getWorkflowRunOfRequest: (...args: unknown[]) => mockRun(...args),
}));
vi.mock('../../src/services/api/workflow-reviews.js', () => ({
  getWorkflowReview: (...args: unknown[]) => mockReview(...args),
}));
// The steps of the run have their own tests: here they are a placeholder.
vi.mock('../../src/components/workflow/WorkflowRunSteps.jsx', () => ({
  default: (props: { requestId: string }) => <div data-testid="steps-of">{props.requestId}</div>,
}));
vi.mock('../../src/components/ProviderIcon.jsx', () => ({
  providerIcon: (provider: string) => <span data-provider={provider} />,
}));
vi.mock('../../src/components/AuthBadge.js', () => ({
  authBadgeFor: (authType: string) => <span data-auth={authType} />,
}));
vi.mock('../../src/components/MessageDetailsSections.jsx', () => ({
  formatParamValue: (value: unknown) => JSON.stringify(value),
}));

import RequestDrawer from '../../src/components/RequestDrawer';

const HELD = 'This answer is held until a person has reviewed it.';

/** A request whose answer a step held: the Request failed, its Provider Attempt succeeded. */
const held = {
  id: 'request-held-1',
  status: 'failed',
  agent_name: 'support',
  provider: 'anthropic',
  model: 'claude-haiku',
  auth_type: 'api_key',
  timestamp: '2026-12-30T15:55:58Z',
  error_message: HELD,
  error_code: 'M205',
  error_origin: 'policy',
  error_class: 'guardrail_blocked',
  attempts: [
    {
      id: 'attempt-1',
      status: 'success',
      provider: 'anthropic',
      model: 'claude-haiku',
      auth_type: 'api_key',
      error_message: null,
      input_tokens: 16,
      output_tokens: 38,
    },
  ],
};

const open = async (message: Record<string, unknown>) => {
  mockDetails.mockResolvedValue({ message });
  render(() => <RequestDrawer messageId={String(message.id)} onClose={() => {}} />);
  await waitFor(() => expect(document.querySelector('.drawer-status')).not.toBeNull());
};
const status = () => document.querySelector('.drawer-status') as HTMLElement;
const note = () => screen.queryByTestId('drawer-workflow-note');

beforeEach(() => {
  vi.clearAllMocks();
  mockRun.mockResolvedValue(null);
});

describe('RequestDrawer: a request its workflow ended', () => {
  it('says a step stopped it, and shows the attempt that succeeded as a success', async () => {
    mockRun.mockResolvedValue({
      id: 'run-1',
      created_at: held.timestamp,
      request_id: held.id,
      result: { steps: [], outcome: 'review', durationMs: 12, error: null, reviewId: 'rev-1' },
    });
    mockReview.mockResolvedValue({ status: 'pending', decided_at: null });
    await open(held);
    expect(status().textContent).toBe('Stopped by the workflow');
    expect(status().classList.contains('drawer-status--error')).toBe(true);
    // The note sits above the steps of the run.
    const steps = screen.getByTestId('steps-of');
    expect(steps.textContent).toBe(held.id);
    expect(note()!.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note()!.textContent).toContain('The model did answer, and was paid');
    expect(note()!.querySelector('q')!.textContent).toBe(HELD);
    // The attempt is the provider's own outcome: a success, with no error card.
    expect(document.querySelector('.attempt-item .attempt-code')!.textContent).toBe('200');
    expect(screen.getByText('Success')).toBeDefined();
    expect(document.querySelector('.drawer-context-card--error')).toBeNull();
    expect(screen.queryByText('Failed')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('drawer-review-state')).toBeDefined());
    expect(screen.getByTestId('drawer-review-state').textContent).toContain('Held for review');
    expect(screen.getByTestId('drawer-review-state').textContent).toContain('Waiting');
    expect(
      screen.getByRole('link', { name: 'Open the Workflow tab of support' }).getAttribute('href'),
    ).toBe('/keys/support/workflow');
  });

  it('says a step stopped a request no model was called for', async () => {
    await open({ ...held, id: 'request-stopped', attempts: [], error_message: 'Not allowed.' });
    expect(status().textContent).toBe('Stopped by the workflow');
    expect(
      screen.getAllByText(
        "A step of this key's workflow stopped this request before a model was called.",
      ),
    ).toHaveLength(2);
    expect(
      screen.queryByText('Manifest rejected this request before contacting a provider.'),
    ).toBeNull();
    expect(document.querySelector('.attempt-item')).toBeNull();
  });

  it('says the workflow could not run', async () => {
    await open({
      ...held,
      id: 'request-broken',
      attempts: [],
      error_code: 'M206',
      error_origin: 'config',
      error_class: 'workflow_failed',
      error_message: "This key's workflow could not run, so the request was stopped.",
    });
    expect(status().textContent).toBe('Workflow could not run');
    expect(note()!.getAttribute('aria-label')).toBe('Workflow could not run');
    expect(mockReview).not.toHaveBeenCalled();
  });

  it('keeps every other failure as it was', async () => {
    await open({
      ...held,
      id: 'request-plain',
      attempts: [],
      error_code: 'M100',
      error_origin: 'config',
      error_class: 'no_provider_key',
    });
    expect(status().textContent).toBe('Failed');
    expect(note()).toBeNull();
    expect(
      screen.getByText('Manifest rejected this request before contacting a provider.'),
    ).toBeDefined();
  });
});
