import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import {
  WORKFLOW_DECISION_LIMITS,
  createDecisionNode,
  type GuardrailConnection,
  type WorkflowDecisionNode,
  type WorkflowDecisionRef,
} from 'manifest-shared';

const mockList = vi.fn();
vi.mock('../../../src/services/api/guardrails.js', () => ({
  listGuardrails: () => mockList(),
}));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import WorkflowDecisionPicker from '../../../src/components/workflow/WorkflowDecisionPicker';

const connection = (over: Partial<GuardrailConnection>): GuardrailConnection => ({
  id: 'd-vercel',
  provider: 'vercel_ai_gateway',
  name: 'Vercel decisions',
  settings: { model: 'typesafe-ai/jev' },
  has_api_key: true,
  created_at: '',
  updated_at: '',
  ...over,
});
const vercel = connection({});
const jev = connection({ id: 'd-jev', provider: 'typesafe_jev', name: 'Jev direct', settings: {} });
const presidio = connection({ id: 'g-presidio', provider: 'presidio', name: 'Personal data' });
const vercelRef: WorkflowDecisionRef = {
  id: 'd-vercel',
  provider: 'vercel_ai_gateway',
  model: null,
  timeoutMs: 2500,
};

const onChange = vi.fn();
const mount = (node: Partial<WorkflowDecisionNode> = {}) =>
  render(() => (
    <WorkflowDecisionPicker node={{ ...createDecisionNode('d'), ...node }} onChange={onChange} />
  ));
const model = () => document.getElementById('wf-decision-model') as HTMLInputElement;
const timeout = () => document.getElementById('wf-decision-timeout') as HTMLInputElement;

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue([vercel, presidio, jev]);
});

describe('WorkflowDecisionPicker: the list', () => {
  it('lists the decision models of the account, not its guardrails', async () => {
    mount();
    await screen.findByRole('radio', { name: /Vercel decisions/ });
    expect(screen.getAllByRole('radio').map((el) => el.textContent)).toEqual([
      'Vercel decisionsVercel AI Gateway · typesafe-ai/jev',
      'Jev directJev',
    ]);
    expect(screen.getByRole('radiogroup', { name: 'Decision model' })).toBeDefined();
    expect(screen.getByText(/on the Decision models page/)).toBeDefined();
    expect(screen.queryByText(/No decision model connected yet/)).toBeNull();
    // Nothing more to set until a decision model is picked.
    expect(model()).toBeNull();
    expect(timeout()).toBeNull();
  });

  it('checks the decision model of the step', async () => {
    mount({ decision: vercelRef });
    const picked = await screen.findByRole('radio', { name: /Vercel decisions/ });
    expect(picked.getAttribute('aria-checked')).toBe('true');
    expect(picked.className).toContain('wf-guardrail--on');
    expect(screen.getByRole('radio', { name: /Jev direct/ }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('claims nothing while the list loads', () => {
    mockList.mockReturnValue(new Promise(() => {}));
    mount();
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByText(/No decision model connected yet/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('links to the Decision models page when none is connected', async () => {
    mockList.mockResolvedValue([presidio]);
    mount();
    await screen.findByText(/No decision model connected yet/);
    expect(screen.getByRole('link', { name: 'Connect one' }).getAttribute('href')).toBe(
      '/decision-models',
    );
  });

  it('says so when the list cannot be read, instead of claiming it is empty', async () => {
    mockList.mockRejectedValue(new Error('offline'));
    mount();
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    expect(screen.queryByText(/No decision model connected yet/)).toBeNull();
  });
});

describe('WorkflowDecisionPicker: picking', () => {
  it('asks the model of the connection, with the default time limit', async () => {
    mount();
    fireEvent.click(await screen.findByRole('radio', { name: /Jev direct/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      decision: {
        id: 'd-jev',
        provider: 'typesafe_jev',
        model: null,
        timeoutMs: WORKFLOW_DECISION_LIMITS.timeoutDefault,
      },
    });
  });

  it('keeps the time limit and drops the model of the other service', async () => {
    mount({ decision: { ...vercelRef, model: 'openai/gpt-6-luna-decisions' } });
    fireEvent.click(await screen.findByRole('radio', { name: /Jev direct/ }));
    expect(onChange.mock.calls[0]![0].decision).toEqual({
      id: 'd-jev',
      provider: 'typesafe_jev',
      model: null,
      timeoutMs: 2500,
    });
  });
});

describe('WorkflowDecisionPicker: the model', () => {
  it('shows the model of the connection once the list has loaded', async () => {
    mount({ decision: vercelRef });
    expect(model().value).toBe('');
    expect(model().placeholder).toBe('Model id');
    expect(screen.getByText('Leave it empty to ask the model of the connection.')).toBeDefined();
    await waitFor(() => expect(model().value).toBe('typesafe-ai/jev'));
    expect(
      screen.getByText('Leave it empty to ask the model of the connection (typesafe-ai/jev).'),
    ).toBeDefined();
  });

  it('shows the model the step names', async () => {
    mount({ decision: { ...vercelRef, model: 'google/gemini-decision-2' } });
    await screen.findByRole('radio', { name: /Vercel decisions/ });
    expect(model().value).toBe('google/gemini-decision-2');
  });

  it('suggests the models the service is known for', async () => {
    mount({ decision: vercelRef });
    await screen.findByRole('radio', { name: /Vercel decisions/ });
    fireEvent.focus(model());
    fireEvent.input(model(), { target: { value: 'gpt-6' } });
    expect(await screen.findByRole('option', { name: /gpt-6-luna-decisions/ })).toBeDefined();
  });

  it('names another model, and none when the field is emptied or names its own', async () => {
    mount({ decision: vercelRef });
    await waitFor(() => expect(model().value).toBe('typesafe-ai/jev'));
    fireEvent.input(model(), { target: { value: 'google/gemini-decision-2' } });
    expect(onChange).toHaveBeenLastCalledWith({
      decision: { ...vercelRef, model: 'google/gemini-decision-2' },
    });
    fireEvent.input(model(), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith({ decision: { ...vercelRef, model: null } });
    fireEvent.input(model(), { target: { value: 'typesafe-ai/jev' } });
    expect(onChange).toHaveBeenLastCalledWith({ decision: { ...vercelRef, model: null } });
  });

  it('suggests nothing for a service whose connection has no model setting', async () => {
    mockList.mockResolvedValue([
      connection({ id: 'd-any', provider: 'compatible_decisions', name: 'Own', settings: {} }),
    ]);
    mount({
      decision: { id: 'd-any', provider: 'compatible_decisions', model: 'mine', timeoutMs: 5000 },
    });
    await screen.findByRole('radio', { name: /Own/ });
    fireEvent.focus(model());
    expect(model().value).toBe('mine');
  });
});

describe('WorkflowDecisionPicker: a connection that is gone', () => {
  it('says the decision model of the step is no longer connected', async () => {
    mount({ decision: { ...vercelRef, id: 'removed' } });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The decision model of this step is no longer connected. Choose another one.',
    );
    // No option is checked, so the first one takes the Tab key.
    expect(screen.getAllByRole('radio').map((el) => el.tabIndex)).toEqual([0, -1]);
  });

  it("says nothing of the kind while the list loads or when it holds the step's", async () => {
    mount({ decision: vercelRef });
    expect(screen.queryByRole('alert')).toBeNull();
    await screen.findByRole('radio', { name: /Vercel decisions/ });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('radio').map((el) => el.tabIndex)).toEqual([0, -1]);
  });
});

describe('WorkflowDecisionPicker: the time limit', () => {
  it('shows the limit in seconds and says what a late answer leads to', () => {
    mount({ decision: vercelRef });
    expect(screen.getByLabelText('Wait at most (seconds)')).toBe(timeout());
    expect(screen.getByText(/takes the unsure branch.* From 0\.2 to 30 seconds\./)).toBeDefined();
    expect(timeout().value).toBe('2.5');
  });

  it('speaks of a review for a step after the model', () => {
    mount({ decision: vercelRef, place: 'response' });
    expect(screen.getByText(/held for review/)).toBeDefined();
  });

  it('changes the time limit, typed in seconds', () => {
    mount({ decision: vercelRef });
    fireEvent.change(timeout(), { target: { value: '1.2' } });
    expect(onChange).toHaveBeenLastCalledWith({ decision: { ...vercelRef, timeoutMs: 1200 } });
    expect(screen.queryByRole('status')).toBeNull();
  });
});
