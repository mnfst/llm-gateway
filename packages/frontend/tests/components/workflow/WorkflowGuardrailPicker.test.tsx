import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import {
  WORKFLOW_LIMITS,
  createGuardNode,
  type GuardrailConnection,
  type WorkflowGuardNode,
  type WorkflowGuardrailRef,
} from 'manifest-shared';

const mockList = vi.fn();
vi.mock('../../../src/services/api/guardrails.js', () => ({
  listGuardrails: () => mockList(),
}));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import WorkflowGuardrailPicker from '../../../src/components/workflow/WorkflowGuardrailPicker';

const connection = (over: Partial<GuardrailConnection>): GuardrailConnection => ({
  id: 'g-presidio',
  provider: 'presidio',
  name: 'Personal data',
  settings: {},
  has_api_key: false,
  created_at: '',
  updated_at: '',
  ...over,
});
const presidio = connection({});
const llama = connection({ id: 'g-llama', provider: 'llama_guard', name: 'Safety' });
const llamaRef: WorkflowGuardrailRef = {
  id: 'g-llama',
  provider: 'llama_guard',
  timeoutMs: 2000,
  onError: 'continue',
};

const onChange = vi.fn();
const mount = (node: Partial<WorkflowGuardNode> = {}, onAnswer = false) =>
  render(() => (
    <WorkflowGuardrailPicker
      node={{ ...createGuardNode('g'), ...node }}
      onAnswer={onAnswer}
      onChange={onChange}
    />
  ));
const radio = (name: RegExp) => screen.getByRole('radio', { name });
const pick = async (name: RegExp) => fireEvent.click(await screen.findByRole('radio', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue([presidio, llama]);
});

describe('WorkflowGuardrailPicker: the list', () => {
  it('lists the connections with what they do, then the built-in patterns', async () => {
    mount();
    await screen.findByRole('radio', { name: /Safety/ });
    expect(screen.getAllByRole('radio').map((el) => el.textContent)).toEqual([
      'Personal dataPresidio · finds personal data',
      'SafetyLlama Guard · gives a verdict',
      'Built-in patternsRun by the gateway itself · no call, no cost',
    ]);
    expect(radio(/Built-in/).getAttribute('aria-checked')).toBe('true');
    expect(radio(/Safety/).getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText(/No guardrail connected yet/)).toBeNull();
  });

  it('checks the connected guardrail of the step', async () => {
    mount({ guardrail: llamaRef, action: 'block' });
    expect(
      (await screen.findByRole('radio', { name: /Safety/ })).getAttribute('aria-checked'),
    ).toBe('true');
    expect(radio(/Built-in/).getAttribute('aria-checked')).toBe('false');
  });

  it('offers the built-in patterns while the list loads, and claims nothing yet', () => {
    mockList.mockReturnValue(new Promise(() => {}));
    mount();
    expect(radio(/Built-in/)).toBeDefined();
    expect(screen.queryByText(/No guardrail connected yet/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('links to the Guardrails page when nothing is connected', async () => {
    mockList.mockResolvedValue([]);
    mount();
    await screen.findByText(/No guardrail connected yet/);
    expect(screen.getByRole('link', { name: 'Connect one' }).getAttribute('href')).toBe(
      '/guardrails',
    );
  });

  it('says so when the list cannot be read, instead of claiming it is empty', async () => {
    mockList.mockRejectedValue(new Error('offline'));
    mount();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('could not be loaded');
    expect(screen.queryByText(/No guardrail connected yet/)).toBeNull();
    expect(radio(/Built-in/)).toBeDefined();
  });

  it('leaves the decision models out: they answer a question, they check nothing', async () => {
    const decision = connection({
      id: 'd-vercel',
      provider: 'vercel_ai_gateway',
      name: 'Vercel decisions',
    });
    mockList.mockResolvedValue([decision, llama]);
    mount();
    await screen.findByRole('radio', { name: /Safety/ });
    expect(screen.queryByText('Vercel decisions')).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('counts an account with decision models only as one without a guardrail', async () => {
    mockList.mockResolvedValue([
      connection({ id: 'd-vercel', provider: 'vercel_ai_gateway', name: 'Vercel decisions' }),
    ]);
    mount();
    await screen.findByText(/No guardrail connected yet/);
  });

  it('leaves out a connection of a provider this dashboard does not know', async () => {
    mockList.mockResolvedValue([connection({ provider: 'future' as never, name: 'New' }), llama]);
    mount();
    await screen.findByRole('radio', { name: /Safety/ });
    expect(screen.queryByText('New')).toBeNull();
  });
});

describe('WorkflowGuardrailPicker: picking', () => {
  it('keeps the action with a guardrail that finds values, before the model', async () => {
    mount({ action: 'redact' });
    await pick(/Personal data/);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      guardrail: {
        id: 'g-presidio',
        provider: 'presidio',
        timeoutMs: WORKFLOW_LIMITS.aiTimeoutDefault,
        onError: 'block',
      },
      label: 'Personal data',
      action: 'redact',
    });
  });

  it('forces a block with a guardrail that only gives a verdict', async () => {
    mount({ action: 'mask' });
    await pick(/Safety/);
    expect(onChange.mock.calls[0]![0]).toMatchObject({ label: 'Safety', action: 'block' });
  });

  it('forces a block after the model, whatever the guardrail returns', async () => {
    mount({ action: 'mask' }, true);
    await pick(/Personal data/);
    expect(onChange.mock.calls[0]![0]).toMatchObject({ label: 'Personal data', action: 'block' });
  });

  it('keeps the timeout and the failure mode when the guardrail changes', async () => {
    mount({ guardrail: llamaRef, action: 'block' });
    await pick(/Personal data/);
    expect(onChange.mock.calls[0]![0].guardrail).toEqual({
      id: 'g-presidio',
      provider: 'presidio',
      timeoutMs: 2000,
      onError: 'continue',
    });
  });

  it('goes back to the built-in patterns', async () => {
    mount({ guardrail: llamaRef, action: 'block' });
    await pick(/Built-in/);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ guardrail: null });
  });
});

describe('WorkflowGuardrailPicker: failure mode', () => {
  it('is only asked for a connected guardrail', async () => {
    mount();
    await waitFor(() => expect(screen.getAllByRole('radio')).toHaveLength(3));
    expect(screen.queryByText('If the guardrail cannot be reached')).toBeNull();
  });

  it('changes the failure mode and nothing else', () => {
    mount({ guardrail: llamaRef, action: 'block' });
    expect(radio(/Go on without it/).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radio(/Stop the request/));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      guardrail: { ...llamaRef, onError: 'block' },
    });
  });

  it('speaks of the answer for a step after the model', () => {
    mount({ guardrail: llamaRef, action: 'block' }, true);
    expect(radio(/Hold the answer back/)).toBeDefined();
    expect(screen.queryByText('Stop the request')).toBeNull();
  });
});
