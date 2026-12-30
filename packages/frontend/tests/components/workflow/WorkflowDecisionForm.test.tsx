import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createDecisionNode, type WorkflowDecisionNode } from 'manifest-shared';

vi.mock('../../../src/services/api/guardrails.js', () => ({
  listGuardrails: () => Promise.resolve([]),
}));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import WorkflowDecisionForm from '../../../src/components/workflow/WorkflowDecisionForm';

const onChange = vi.fn();
const mount = (
  over: Partial<WorkflowDecisionNode> = {},
  place: 'request' | 'response' = 'request',
) =>
  render(() => (
    <WorkflowDecisionForm
      node={{ ...createDecisionNode('d', place), ...over }}
      onChange={onChange}
    />
  ));
const field = <T extends HTMLElement = HTMLInputElement>(id: string) =>
  document.getElementById(id) as T;
const sentence = () => screen.getByTestId('decision-thresholds').textContent;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowDecisionForm before the model', () => {
  it('asks who answers, the question, the type of answer and the thresholds', () => {
    mount();
    expect(screen.getByRole('radiogroup', { name: 'Decision model' })).toBeDefined();
    expect(field('wf-decision-question').getAttribute('placeholder')).toContain('this request');
    expect(screen.getByText(/It must have a yes or no answer\.$/)).toBeDefined();
    expect(screen.getByRole('radio', { name: 'Yes or no' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByText('Three branches: yes, unsure and no.')).toBeDefined();
    expect(screen.getByLabelText('Yes from 80%')).toBeDefined();
    expect(screen.getByLabelText('No under 30%')).toBeDefined();
    expect(sentence()).toBe('Yes from 80%, no under 30%, unsure in between.');
    expect(field('wf-decision-message')).toBeNull();
    expect(screen.queryByText('Options')).toBeNull();
  });

  it('asks about the last message unless told to read the whole conversation', () => {
    mount();
    const group = screen.getByRole('radiogroup', { name: 'What the question is asked about' });
    expect(group).toBeDefined();
    expect(
      screen
        .getByRole('radio', { name: 'The last message and what follows it' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'The whole conversation' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ reads: 'conversation' });
  });

  it('writes the question', () => {
    mount();
    fireEvent.input(field('wf-decision-question'), { target: { value: 'Is it risky?' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ instructions: 'Is it risky?' });
  });

  it('moves the thresholds, and never lets "no" start above "yes"', () => {
    mount();
    fireEvent.input(field('wf-decision-yes'), { target: { value: '20' } });
    expect(onChange).toHaveBeenLastCalledWith({ yesAt: 0.2, noBelow: 0.2 });
    fireEvent.input(field('wf-decision-no'), { target: { value: '95' } });
    expect(onChange).toHaveBeenLastCalledWith({ noBelow: 0.8 });
  });

  it('turns the question into a choice that keeps its branches and their steps', () => {
    mount({ outputs: { yes: 'a', unsure: 'b', no: 'c' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Yes or no' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Choice' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      kind: 'choice',
      choices: [
        { value: 'yes', description: '' },
        { value: 'no', description: '' },
      ],
      outputs: { yes: 'a', unsure: 'b', no: 'c' },
    });
  });

  it('shows the options of a choice in place of the thresholds', () => {
    mount({ kind: 'choice', choices: [{ value: 'billing', description: '' }] });
    expect(screen.getByLabelText('Option 1 name')).toBeDefined();
    expect(screen.getByText(/One branch per option, and "unsure" when/)).toBeDefined();
    expect(screen.getByText(/answers with one of the options below/)).toBeDefined();
    expect(screen.queryByTestId('decision-thresholds')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove option 1' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ choices: [], outputs: { unsure: null } });
  });
});

describe('WorkflowDecisionForm after the model', () => {
  it('only asks yes or no, and says what each answer does to the answer of the model', () => {
    mount({}, 'response');
    expect(screen.queryByRole('radiogroup', { name: 'Type of answer' })).toBeNull();
    // After the model the question is asked about the answer: nothing to choose.
    expect(
      screen.queryByRole('radiogroup', { name: 'What the question is asked about' }),
    ).toBeNull();
    expect(field('wf-decision-question').getAttribute('placeholder')).toContain('this answer');
    expect(screen.getByText(/yes blocks the answer/)).toBeDefined();
    expect(sentence()).toBe('Blocked from 80%, let out under 30%, held for review in between.');
    expect(field<HTMLTextAreaElement>('wf-decision-message').value).toContain(
      'stopped by a policy',
    );
    expect(field<HTMLTextAreaElement>('wf-decision-review-message').value).toContain(
      'until a person has reviewed it',
    );
  });

  it('keeps the thresholds for a step that was a choice before it moved', () => {
    mount({ kind: 'choice' }, 'response');
    expect(screen.getByTestId('decision-thresholds')).toBeDefined();
    expect(screen.queryByText('Options')).toBeNull();
  });

  it('writes the two messages sent in place of the answer', () => {
    mount({}, 'response');
    fireEvent.input(field('wf-decision-message'), { target: { value: 'Not allowed' } });
    expect(onChange).toHaveBeenLastCalledWith({ message: 'Not allowed' });
    fireEvent.input(field('wf-decision-review-message'), { target: { value: 'Wait' } });
    expect(onChange).toHaveBeenLastCalledWith({ reviewMessage: 'Wait' });
  });
});
