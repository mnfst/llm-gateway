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
const onPickModel = vi.fn();
const mount = (node: Partial<WorkflowGuardNode> = {}, onAnswer = false) =>
  render(() => (
    <WorkflowGuardForm
      node={{ ...createGuardNode('g'), ...node }}
      onAnswer={onAnswer}
      models={[]}
      customProviders={[]}
      onPickModel={onPickModel}
      onChange={onChange}
    />
  ));
const connected = (provider: GuardrailProviderId) => ({
  guardrail: { id: 'c', provider, timeoutMs: 8000, onError: 'block' as const },
});
const actions = () => screen.queryByRole('radiogroup', { name: 'Action' });
const message = () => screen.queryByLabelText('Answer sent to the caller');
const terms = () => screen.queryByLabelText('Names and words of your own');
const aiSwitch = () => screen.queryByRole('switch', { name: 'Find names with a model' });

beforeEach(() => vi.clearAllMocks());

describe('WorkflowGuardForm: which settings show', () => {
  it('shows everything for the built-in patterns before the model', () => {
    mount();
    expect(actions()).not.toBeNull();
    expect(screen.getByText('Look for')).toBeDefined();
    expect(terms()).not.toBeNull();
    expect(aiSwitch()).not.toBeNull();
    expect(message()).toBeNull();
  });

  it('can only block after the model, and finds no names with a model there', () => {
    mount({ action: 'block', message: 'Held back' }, true);
    expect(actions()).toBeNull();
    expect(screen.getByText(/The answer is stopped when this guardrail flags it/)).toBeDefined();
    expect((message() as HTMLTextAreaElement).value).toBe('Held back');
    expect(screen.getByText('Look for')).toBeDefined();
    expect(terms()).not.toBeNull();
    expect(aiSwitch()).toBeNull();
  });

  it('can only block with a verdict, and hides the built-in settings', () => {
    mount({ ...connected('llama_guard'), action: 'block' });
    expect(actions()).toBeNull();
    expect(screen.getByText(/The request is stopped when this guardrail flags it/)).toBeDefined();
    expect(message()).not.toBeNull();
    expect(screen.queryByText('Look for')).toBeNull();
    expect(terms()).toBeNull();
    expect(aiSwitch()).toBeNull();
  });

  it('keeps the actions with a guardrail that finds values, until it reads the answer', () => {
    const { unmount } = mount(connected('presidio'));
    expect(actions()).not.toBeNull();
    expect(screen.queryByText('Look for')).toBeNull();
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
    fireEvent.click(screen.getByRole('radio', { name: 'Remove' }));
    expect(onChange).toHaveBeenLastCalledWith({ action: 'redact' });
    fireEvent.input(message()!, { target: { value: 'No' } });
    expect(onChange).toHaveBeenLastCalledWith({ message: 'No' });
  });

  it('switches detectors on and off, in the order of the list', () => {
    mount({ detectors: ['phone'] });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Email/ }));
    expect(onChange).toHaveBeenLastCalledWith({ detectors: ['email', 'phone'] });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Phone/ }));
    expect(onChange).toHaveBeenLastCalledWith({ detectors: [] });
  });

  it('reads one word per line, without duplicates or single characters', () => {
    mount();
    fireEvent.change(terms()!, { target: { value: ' Jane Cooper \n\nx\njane cooper\nBluebird' } });
    expect(onChange).toHaveBeenLastCalledWith({ terms: ['Jane Cooper', 'Bluebird'] });
  });

  it('switches the detection model on with safe defaults', () => {
    mount();
    fireEvent.click(aiSwitch()!);
    expect(onChange.mock.calls[0]![0].ai).toMatchObject({
      route: null,
      kinds: ['person'],
      onError: 'block',
    });
  });

  it('edits the detection model, and switches it off', () => {
    const ai = {
      route: null,
      kinds: ['address' as const],
      timeoutMs: 900,
      onError: 'block' as const,
    };
    mount({ ai });
    fireEvent.click(screen.getByRole('checkbox', { name: 'People' }));
    expect(onChange).toHaveBeenLastCalledWith({ ai: { ...ai, kinds: ['person', 'address'] } });
    fireEvent.click(screen.getByRole('radio', { name: 'Go on without it' }));
    expect(onChange).toHaveBeenLastCalledWith({ ai: { ...ai, onError: 'continue' } });
    fireEvent.click(screen.getByRole('button', { name: /Choose a model/ }));
    expect(onPickModel).toHaveBeenCalledOnce();
    fireEvent.click(aiSwitch()!);
    expect(onChange).toHaveBeenLastCalledWith({ ai: null });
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
