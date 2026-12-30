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

describe('WorkflowGuardrailPicker: the name and the action of the step', () => {
  it('keeps a name the step was given', async () => {
    mount({ label: 'Check for client names', action: 'mask' });
    await pick(/Personal data/);
    expect(onChange.mock.calls[0]![0]).not.toHaveProperty('label');
  });

  it('renames a step that carries the name of the guardrail it had', async () => {
    mount({ guardrail: llamaRef, label: 'Safety', action: 'block' });
    await pick(/Personal data/);
    expect(onChange.mock.calls[0]![0].label).toBe('Personal data');
  });

  // Good test: trying a guardrail that can only block must not cost the step its action.
  it('gives the step its action back once its guardrail can mask again', async () => {
    const [node, setNode] = createSignal<WorkflowGuardNode>({
      ...createGuardNode('g'),
      action: 'redact',
    });
    onChange.mockImplementation((patch) => setNode({ ...node(), ...patch }));
    render(() => <WorkflowGuardrailPicker node={node()} onAnswer={false} onChange={onChange} />);
    await pick(/Safety/);
    expect(node().action).toBe('block');
    await pick(/Safety/);
    expect(node().action).toBe('block');
    await pick(/Personal data/);
    expect(node().action).toBe('redact');
    // A block chosen with a guardrail that can mask is a choice: it stays.
    setNode({ ...node(), action: 'block' });
    await pick(/Personal data/);
    expect(node().action).toBe('block');
  });

  it('carries no action from one step to the next', async () => {
    const [node, setNode] = createSignal<WorkflowGuardNode>({
      ...createGuardNode('g'),
      action: 'mask',
    });
    onChange.mockImplementation((patch) => setNode({ ...node(), ...patch }));
    render(() => <WorkflowGuardrailPicker node={node()} onAnswer={false} onChange={onChange} />);
    await pick(/Safety/);
    setNode({ ...createGuardNode('other'), guardrail: llamaRef, action: 'block' });
    await pick(/Personal data/);
    expect(node().action).toBe('block');
  });
});

describe('WorkflowGuardrailPicker: a guardrail that is gone', () => {
  it('says the guardrail of the step is no longer connected', async () => {
    mount({ guardrail: { ...llamaRef, id: 'removed' }, action: 'block' });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The guardrail of this step is no longer connected. Choose another one.',
    );
    expect(
      screen.getAllByRole('radio', { name: /Personal data|Safety/ }).map((el) => el.tabIndex),
    ).toEqual([0, -1]);
  });

  it('says nothing of the kind for a guardrail the account has', async () => {
    mount({ guardrail: llamaRef, action: 'block' });
    await screen.findByRole('radio', { name: /Safety/ });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.getAllByRole('radio', { name: /Personal data|Safety/ }).map((el) => el.tabIndex),
    ).toEqual([-1, 0]);
  });
});

describe('WorkflowGuardrailPicker: the time limit', () => {
  const limit = () => document.getElementById('wf-guard-timeout') as HTMLInputElement;

  it('shows how long the step waits, in seconds, and changes it', () => {
    mount({ guardrail: llamaRef, action: 'block' });
    expect(limit().value).toBe('2');
    expect(screen.getByText(/Past it, the step does what is chosen below\./)).toBeDefined();
    fireEvent.change(limit(), { target: { value: '4.5' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      guardrail: { ...llamaRef, timeoutMs: 4500 },
    });
  });
});

describe('WorkflowGuardrailPicker: failure mode', () => {
  it('is only asked once a guardrail is picked', async () => {
    mount();
    await waitFor(() => expect(screen.getAllByRole('radio')).toHaveLength(2));
    expect(screen.queryByText('If the guardrail fails or takes too long')).toBeNull();
    expect(document.getElementById('wf-guard-timeout')).toBeNull();
  });

  it.each([
    [
      'continue',
      false,
      /^The request goes on unchecked when the guardrail is down, slow or busy\. A text the guardrail cannot read is still stopped\.$/,
    ],
    ['continue', true, /^The answer goes out unchecked when the guardrail is down/],
    ['block', false, /the request could not be checked\. No model is called\.$/],
    ['block', true, /the answer could not be checked\. No unchecked answer goes out\.$/],
  ] as const)(
    'says what "%s" means for the caller (after the model: %s)',
    (onError, onAnswer, words) => {
      mount({ guardrail: { ...llamaRef, onError }, action: 'block' }, onAnswer);
      expect(
        screen.getByRole('radiogroup', { name: 'If the guardrail fails or takes too long' }),
      ).toBeDefined();
      expect(screen.getByText(words)).toBeDefined();
    },
  );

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
