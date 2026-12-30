import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createBlockNode,
  createGuardNode,
  type GuardrailProviderId,
  type WorkflowGuardNode,
} from 'manifest-shared';

vi.mock('../../../src/services/api/guardrails.js', () => ({
  listGuardrails: () =>
    Promise.resolve([{ id: 'c', provider: 'presidio', name: 'Personal data', settings: {} }]),
}));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import {
  WorkflowBlockForm,
  WorkflowGuardForm,
  WorkflowRestoreNote,
} from '../../../src/components/workflow/WorkflowGuardForm';

const onChange = vi.fn();
const mount = (node: Partial<WorkflowGuardNode> = {}, onAnswer = false) =>
  render(() => (
    <WorkflowGuardForm
      node={{ ...createGuardNode('g'), ...node }}
      onAnswer={onAnswer}
      onChange={onChange}
    />
  ));
const connected = (provider: GuardrailProviderId) => ({
  guardrail: { id: 'c', provider, timeoutMs: 8000, onError: 'block' as const },
});
const actions = () => screen.queryByRole('radiogroup', { name: 'Action' });
const message = () => screen.queryByLabelText('Answer sent to the caller');
/** The settings of the checks the gateway once ran by itself: patterns, words, a detection model. */
const ownChecks = () => [
  screen.queryByText('Look for'),
  screen.queryByLabelText('Names and words of your own'),
  screen.queryByRole('switch'),
  screen.queryByRole('checkbox'),
  screen.queryByRole('button', { name: /Choose a model/ }),
];

beforeEach(() => vi.clearAllMocks());

describe('WorkflowGuardForm: which settings show', () => {
  it('asks for a guardrail and an action before the model, and has no check of its own', async () => {
    mount();
    expect(await screen.findByRole('radio', { name: /^Personal data/ })).toBeDefined();
    expect(screen.getByRole('radiogroup', { name: 'Guardrail' })).toBeDefined();
    expect(actions()).not.toBeNull();
    expect(screen.getByText(/replaced with a placeholder such as \[EMAIL_1\]/)).toBeDefined();
    expect(message()).toBeNull();
    expect(ownChecks()).toEqual([null, null, null, null, null]);
  });

  it.each([
    ['redact', /It cannot be put back in the answer/],
    ['block', /stopped as soon as one value is found/],
  ] as const)('explains what %s does', (action, hint) => {
    mount({ ...connected('presidio'), action });
    expect(screen.getByText(hint)).toBeDefined();
    expect(message() !== null).toBe(action === 'block');
  });

  it('can only block after the model, with or without a guardrail', () => {
    mount({ action: 'block', message: 'Held back' }, true);
    expect(actions()).toBeNull();
    expect(screen.getByText(/The answer is stopped when this guardrail flags it/)).toBeDefined();
    expect((message() as HTMLTextAreaElement).value).toBe('Held back');
    expect(ownChecks()).toEqual([null, null, null, null, null]);
  });

  it('can only block with a verdict', () => {
    mount({ ...connected('llama_guard'), action: 'block' });
    expect(actions()).toBeNull();
    expect(screen.getByText(/The request is stopped when this guardrail flags it/)).toBeDefined();
    expect(message()).not.toBeNull();
    expect(ownChecks()).toEqual([null, null, null, null, null]);
  });

  it('keeps the actions with a guardrail that finds values, until it reads the answer', () => {
    const { unmount } = mount(connected('presidio'));
    expect(actions()).not.toBeNull();
    expect(ownChecks()).toEqual([null, null, null, null, null]);
    unmount();
    mount({ ...connected('presidio'), action: 'block' }, true);
    expect(actions()).toBeNull();
  });
});

describe('WorkflowGuardForm: edits', () => {
  it('tells the guardrail picker that the step reads the answer', async () => {
    mount({ action: 'mask' }, true);
    fireEvent.click(await screen.findByRole('radio', { name: /^Personal data/ }));
    expect(onChange.mock.calls[0]![0]).toMatchObject({
      guardrail: { id: 'c', provider: 'presidio' },
      action: 'block',
    });
  });

  it('changes the action and the message', () => {
    mount({ action: 'block' });
    fireEvent.click(screen.getByRole('radio', { name: 'Redact' }));
    expect(onChange).toHaveBeenLastCalledWith({ action: 'redact' });
    fireEvent.input(message()!, { target: { value: 'No' } });
    expect(onChange).toHaveBeenLastCalledWith({ message: 'No' });
  });
});

describe('WorkflowBlockForm and WorkflowRestoreNote', () => {
  it('edits the refusal', () => {
    render(() => <WorkflowBlockForm node={createBlockNode('b')} onChange={onChange} />);
    fireEvent.input(message()!, { target: { value: 'Not here' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ message: 'Not here' });
  });

  it('says the masked values are never stored', () => {
    render(() => <WorkflowRestoreNote />);
    expect(screen.getByText(/never stored/)).toBeDefined();
  });
});
