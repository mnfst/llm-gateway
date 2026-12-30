import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  WORKFLOW_DECISION_LIMITS,
  createDecisionNode,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import WorkflowDecisionChoices from '../../../src/components/workflow/WorkflowDecisionChoices';
import type { DecisionPatch } from '../../../src/services/workflow-decision';

const options = (...values: string[]) => values.map((value) => ({ value, description: '' }));
const choice = (over: Partial<WorkflowDecisionNode> = {}): WorkflowDecisionNode => ({
  ...createDecisionNode('d'),
  kind: 'choice',
  choices: options('billing', 'support'),
  outputs: { billing: 'a', support: 'b', unsure: 'c' },
  ...over,
});

const onChange = vi.fn();
/** The editor on a step that takes every change, as the inspector does. */
function mount(start: WorkflowDecisionNode = choice()) {
  const [node, setNode] = createSignal(start);
  onChange.mockImplementation((patch: DecisionPatch) => setNode({ ...node(), ...patch }));
  render(() => <WorkflowDecisionChoices node={node()} onChange={onChange} />);
  return node;
}
const nameOf = (n: number) => screen.getByLabelText(`Option ${n} name`) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.input(input, { target: { value } });

beforeEach(() => vi.clearAllMocks());

describe('WorkflowDecisionChoices: the options', () => {
  it('lists the options with their description', () => {
    mount(choice({ choices: [{ value: 'billing', description: 'Invoices' }] }));
    expect(nameOf(1).value).toBe('billing');
    expect((screen.getByLabelText('Option 1 description') as HTMLInputElement).value).toBe(
      'Invoices',
    );
    expect(screen.getByText(/One branch per option/)).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renames an option as it is typed, and its branch keeps its connection', () => {
    const node = mount();
    type(nameOf(1), 'Technical Support');
    expect(nameOf(1).value).toBe('technical-support');
    expect(onChange).toHaveBeenLastCalledWith({
      choices: options('technical-support', 'support'),
      outputs: { 'technical-support': 'a', support: 'b', unsure: 'c' },
    });
    expect(node().outputs).not.toHaveProperty('billing');
  });

  it.each([
    ['unsure', /"unsure" is the branch taken on a doubt/],
    ['support', /Another option has this name/],
    ['', /Give this option a name/],
    ['-x', /lower-case letters/],
  ])('keeps the last good name while "%s" is typed, and says why', (value, reason) => {
    const node = mount();
    type(nameOf(1), value);
    expect(screen.getByRole('alert').textContent).toMatch(reason);
    expect(nameOf(1).getAttribute('aria-invalid')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
    expect(node().choices[0]!.value).toBe('billing');
  });

  it('does not rename an option to the name it has', () => {
    mount();
    type(nameOf(1), 'billing');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('describes an option without touching the branches', () => {
    mount();
    type(screen.getByLabelText('Option 2 description') as HTMLInputElement, 'Anything else');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({
      choices: [
        { value: 'billing', description: '' },
        { value: 'support', description: 'Anything else' },
      ],
    });
  });

  it('removes an option with its branch, and the rows follow', () => {
    const node = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove option 1' }));
    expect(node().choices).toEqual(options('support'));
    expect(node().outputs).toEqual({ support: 'b', unsure: 'c' });
    expect(nameOf(1).value).toBe('support');
    expect(screen.queryByLabelText('Option 2 name')).toBeNull();
  });

  it('adds an option under a free name, with an open branch', () => {
    const node = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add an option' }));
    expect(node().choices.map((option) => option.value)).toEqual([
      'billing',
      'support',
      'option-3',
    ]);
    expect(node().outputs).toEqual({ billing: 'a', support: 'b', 'option-3': null, unsure: 'c' });
    expect(nameOf(3).value).toBe('option-3');
  });

  it('offers no more options than a step can have', () => {
    const names = Array.from({ length: WORKFLOW_DECISION_LIMITS.choices }, (_, i) => `o${i}`);
    mount(choice({ choices: options(...names) }));
    expect(screen.queryByRole('button', { name: 'Add an option' })).toBeNull();
  });
});

describe('WorkflowDecisionChoices: the confidence', () => {
  it('sets under which confidence the step takes the unsure branch', () => {
    mount();
    const range = screen.getByLabelText('Take "unsure" under 60% confidence') as HTMLInputElement;
    fireEvent.input(range, { target: { value: '75' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ minConfidence: 0.75 });
    expect(screen.getByLabelText('Take "unsure" under 75% confidence')).toBeDefined();
  });

  it('says what happens with a model that gives no confidence', () => {
    mount();
    expect(
      screen.getByText(
        /A model that gives no confidence counts as unsure, unless the minimum is 0\.$/,
      ),
    ).toBeDefined();
  });
});
