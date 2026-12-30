import { createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@solidjs/testing-library';
import {
  WORKFLOW_CONDITION_MAX_RULES,
  createConditionNode,
  createConditionRule,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
} from 'manifest-shared';
import WorkflowConditionForm from '../../../src/components/workflow/WorkflowConditionForm';

const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  ...over,
});
/** An If step with three branches. */
const three = (): WorkflowConditionNode => ({
  ...createConditionNode('gate'),
  rules: [
    rule('b1', { label: 'Pro', key: 'x-plan', value: 'pro' }),
    rule('b2', { key: 'x-plan', value: 'team' }),
    rule('b3', { source: 'tag', key: 'team', operator: 'exists' }),
  ],
  outputs: { b1: 'pro', b2: 'team', b3: null, else: 'model' },
});

const said = vi.fn();
/** The form on a step that takes its changes, as the editor does. */
function mount(start: WorkflowConditionNode = three()) {
  const [node, setNode] = createSignal(start);
  render(() => (
    <WorkflowConditionForm
      node={node()}
      onChange={(patch, note) => {
        said(note);
        setNode({ ...node(), ...patch });
      }}
    />
  ));
  return { node };
}
const rows = () => [...document.querySelectorAll<HTMLElement>('.wf-branches > li')];
const names = () => rows().map((row) => row.querySelector('.wf-branch__name')!.textContent);
/** The button that opens a branch: its number is decoration, its name is the branch's. */
const toggle = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowConditionForm: the list of branches', () => {
  it('lists the branches in the order they are checked, then "Otherwise"', () => {
    mount();
    expect(screen.getByRole('list', { name: 'Branches' })).toBeDefined();
    expect(names()).toEqual(['Pro', 'x-plan = team', 'tag team is set', 'Otherwise']);
    expect(document.body.textContent).toContain('The first branch that matches wins.');
    const last = rows().at(-1)!;
    expect(last.className).toContain('wf-branch--otherwise');
    expect(last.textContent).toContain('When no branch matches');
    // "Otherwise" cannot be moved, removed or opened.
    expect(within(last).queryByRole('button')).toBeNull();
  });

  it('keeps a long list short: branches are closed until one is opened, one at a time', () => {
    mount();
    expect(screen.queryByLabelText('Branch name')).toBeNull();
    expect(toggle('Pro').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle('Pro'));
    expect(toggle('Pro').getAttribute('aria-expanded')).toBe('true');
    expect(field('Branch name').value).toBe('Pro');
    fireEvent.click(toggle('x-plan = team'));
    expect(toggle('Pro').getAttribute('aria-expanded')).toBe('false');
    expect(field('Branch name').value).toBe('');
    fireEvent.click(toggle('x-plan = team'));
    expect(screen.queryByLabelText('Branch name')).toBeNull();
  });

  it('opens the only branch of a new If step, which reads a header', () => {
    mount(createConditionNode('gate'));
    expect(names()).toEqual(['New branch', 'Otherwise']);
    expect(field('Header name').value).toBe('');
    expect(screen.getByRole('radio', { name: 'Header' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('WorkflowConditionForm: adding, moving and removing', () => {
  it('adds a branch before "Otherwise" and opens it', () => {
    const { node } = mount();
    fireEvent.click(button('Add a branch'));
    expect(names()).toEqual(['Pro', 'x-plan = team', 'tag team is set', 'New branch', 'Otherwise']);
    expect(node().outputs).toEqual({ b1: 'pro', b2: 'team', b3: null, b4: null, else: 'model' });
    expect(toggle('New branch').getAttribute('aria-expanded')).toBe('true');
    expect(said).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('stops at the most branches a step can hold', () => {
    const rules = Array.from({ length: WORKFLOW_CONDITION_MAX_RULES }, (_, i) => rule(`b${i + 1}`));
    mount({ ...three(), rules });
    expect(screen.queryByRole('button', { name: 'Add a branch' })).toBeNull();
    expect(document.body.textContent).toContain(
      `An If step has at most ${WORKFLOW_CONDITION_MAX_RULES} branches.`,
    );
  });

  it('moves a branch with the keyboard, and keeps the focus on it', () => {
    const { node } = mount();
    const down = button('Move the "Pro" branch down');
    down.focus();
    fireEvent.click(down);
    expect(names().slice(0, 3)).toEqual(['x-plan = team', 'Pro', 'tag team is set']);
    expect(Object.keys(node().outputs)).toEqual(['b2', 'b1', 'b3', 'else']);
    expect(document.activeElement).toBe(button('Move the "Pro" branch down'));
    fireEvent.click(button('Move the "Pro" branch down'));
    // Last now: it cannot go further down, so the focus goes to the way back up.
    expect(button('Move the "Pro" branch down').disabled).toBe(true);
    expect(document.activeElement).toBe(button('Move the "Pro" branch up'));
    fireEvent.click(button('Move the "Pro" branch up'));
    expect(names().slice(0, 3)).toEqual(['x-plan = team', 'Pro', 'tag team is set']);
    expect(button('Move the "x-plan = team" branch up').disabled).toBe(true);
  });

  it('removes a branch with its output, and says so for the undo bar', () => {
    const { node } = mount();
    fireEvent.click(button('Remove the "x-plan = team" branch'));
    expect(names()).toEqual(['Pro', 'tag team is set', 'Otherwise']);
    expect(node().outputs).toEqual({ b1: 'pro', b3: null, else: 'model' });
    expect(said).toHaveBeenCalledExactlyOnceWith('The "x-plan = team" branch was removed.');
  });
});

describe('WorkflowConditionForm: what a branch checks', () => {
  it('names a branch, which is what the canvas shows', () => {
    const { node } = mount();
    fireEvent.click(toggle('x-plan = team'));
    const name = field('Branch name');
    expect(name.placeholder).toBe('x-plan = team');
    fireEvent.input(name, { target: { value: 'Team plan' } });
    expect(node().rules[1]!.label).toBe('Team plan');
    expect(names()[1]).toBe('Team plan');
    // The field is still the same one: typing does not lose the focus.
    expect(field('Branch name')).toBe(name);
  });

  it('says who sets a header, a metadata key and a tag', () => {
    mount();
    fireEvent.click(toggle('Pro'));
    const hint = () => document.querySelector('.wf-branch__fields')!.textContent!;
    expect(hint()).toContain('Read from the x-plan header of the request. The caller sets it.');
    fireEvent.click(screen.getByRole('radio', { name: 'Metadata' }));
    expect(field('Metadata key').value).toBe('x-plan');
    expect(hint()).toContain('Read from metadata.x-plan in the request body');
    expect(hint()).toContain('x-manifest-metadata-x-plan header. The caller sets it.');
    fireEvent.click(screen.getByRole('radio', { name: 'Key tag' }));
    expect(hint()).toContain(
      'Read from the x-plan tag of this key. Whoever manages the key sets it: a request cannot change it.',
    );
  });

  it('shows an example while the branch reads nothing yet', () => {
    mount(createConditionNode('gate'));
    expect(document.querySelector('.wf-branch__fields')!.textContent).toContain(
      'Read from the x-plan header',
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Key tag' }));
    expect(field('Tag name').placeholder).toBe('team');
  });

  it('takes out of the name the characters it cannot hold, as they are typed', () => {
    const { node } = mount();
    fireEvent.click(toggle('Pro'));
    const key = field('Header name');
    fireEvent.input(key, { target: { value: 'X-Team Name!' } });
    expect(key.value).toBe('x-teamname');
    expect(node().rules[0]!.key).toBe('x-teamname');
    fireEvent.input(key, { target: { value: 'x-team' } });
    expect(node().rules[0]!.key).toBe('x-team');
  });

  it('cleans the name again when the branch reads something else', () => {
    const { node } = mount({
      ...three(),
      rules: [rule('b1', { source: 'metadata', key: '_private' })],
    });
    // The only branch of a step is open.
    expect(names()[0]).toBe('metadata _private = …');
    fireEvent.click(screen.getByRole('radio', { name: 'Key tag' }));
    expect(node().rules[0]).toMatchObject({ source: 'tag', key: 'private' });
  });

  it('compares with a value, unless the branch only asks that one is set', () => {
    const { node } = mount();
    fireEvent.click(toggle('Pro'));
    fireEvent.input(field('Value'), { target: { value: 'enterprise' } });
    expect(node().rules[0]!.value).toBe('enterprise');
    fireEvent.click(screen.getByRole('radio', { name: 'Contains' }));
    expect(node().rules[0]!.operator).toBe('contains');
    fireEvent.click(screen.getByRole('radio', { name: 'Is set' }));
    expect(screen.queryByLabelText('Value')).toBeNull();
    expect(names()[0]).toBe('Pro');
  });
});
