import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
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
  // Good test: the only choices are the services the account connected. Nothing the
  // gateway would run by itself is offered, and no guardrail is chosen for the user.
  it('lists the connections with what they do, and nothing else', async () => {
    mount();
    await screen.findByRole('radio', { name: /Safety/ });
    const radios = screen.getAllByRole('radio');
    expect(radios.map((el) => el.textContent)).toEqual([
      'Personal dataPresidio · finds personal data',
      'SafetyLlama Guard · flags a text or lets it pass',
    ]);
    expect(radios.map((el) => el.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(screen.queryByText(/Built-in/)).toBeNull();
    expect(screen.queryByText(/No guardrail connected yet/)).toBeNull();
  });

  it('checks the connected guardrail of the step', async () => {
    mount({ guardrail: llamaRef, action: 'block' });
    expect(
      (await screen.findByRole('radio', { name: /Safety/ })).getAttribute('aria-checked'),
    ).toBe('true');
    expect(radio(/Personal data/).getAttribute('aria-checked')).toBe('false');
  });

  it('offers nothing while the list loads, and claims nothing yet', () => {
    mockList.mockReturnValue(new Promise(() => {}));
    mount();
    expect(screen.getByRole('radiogroup', { name: 'Guardrail' })).toBeDefined();
    expect(screen.queryAllByRole('radio')).toEqual([]);
    expect(screen.queryByText(/No guardrail connected yet/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the step cannot run, and links to the Guardrails page, when nothing is connected', async () => {
    mockList.mockResolvedValue([]);
    mount();
    const note = await screen.findByText(/No guardrail connected yet/);
    expect(note.textContent).toContain('This step cannot run without one.');
    expect(screen.getByRole('link', { name: 'Connect a guardrail' }).getAttribute('href')).toBe(
      '/guardrails',
    );
    expect(screen.queryAllByRole('radio')).toEqual([]);
  });

  it('says so when the list cannot be read, instead of claiming it is empty', async () => {
    mockList.mockRejectedValue(new Error('offline'));
    mount();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('could not be loaded');
    expect(screen.queryByText(/No guardrail connected yet/)).toBeNull();
    expect(screen.queryAllByRole('radio')).toEqual([]);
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
    expect(screen.getAllByRole('radio')).toHaveLength(1);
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
        timeoutMs: WORKFLOW_LIMITS.serviceTimeoutDefault,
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

  it('has no way back to a step without a guardrail: every choice names a connection', async () => {
    mount({ guardrail: llamaRef, action: 'block' });
    await screen.findByRole('radio', { name: /Safety/ });
    for (const option of screen.getAllByRole('radio', { name: /Personal data|Safety/ })) {
      fireEvent.click(option);
    }
    expect(onChange).toHaveBeenCalledTimes(2);
    for (const [patch] of onChange.mock.calls) {
      expect(patch.guardrail).toMatchObject({ id: expect.stringMatching(/^g-/) });
    }
  });
});
