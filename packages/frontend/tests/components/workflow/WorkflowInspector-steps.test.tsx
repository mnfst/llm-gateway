import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createBlockNode,
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  type WorkflowIssue,
  type WorkflowNode,
  type WorkflowWarning,
} from 'manifest-shared';

vi.mock('../../../src/services/api/guardrails.js', () => ({
  listGuardrails: () => Promise.resolve([]),
}));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import WorkflowInspector from '../../../src/components/workflow/WorkflowInspector';

const onChange = vi.fn();
const onPickModel = vi.fn();
const onSwap = vi.fn();
const onDelete = vi.fn();
const onClose = vi.fn();
const onSave = vi.fn();
const onWidth = vi.fn();
interface Extra {
  warnings?: WorkflowWarning[];
  dirty?: boolean;
  saving?: boolean;
  suspended?: boolean;
  afterUnsure?: boolean;
}
const mount = (
  node: WorkflowNode,
  onAnswer = false,
  issues: WorkflowIssue[] = [],
  extra: Extra = {},
) =>
  render(() => (
    <WorkflowInspector
      node={node}
      onAnswer={onAnswer}
      afterUnsure={extra.afterUnsure}
      issues={issues}
      warnings={extra.warnings}
      models={[]}
      customProviders={[]}
      dirty={extra.dirty ?? false}
      saving={extra.saving ?? false}
      suspended={extra.suspended}
      onChange={onChange}
      onPickModel={onPickModel}
      onSwap={onSwap}
      onDelete={onDelete}
      onClose={onClose}
      onSave={onSave}
      onWidth={onWidth}
    />
  ));
const issue = (message: string): WorkflowIssue => ({
  nodeId: 'd',
  port: null,
  code: 'missing_decision',
  message,
});
const hint = () => document.querySelector('.wf-inspector__hint')!.textContent;
const tile = () => document.querySelector('.wf-inspector__tile')!;
const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

beforeEach(() => vi.clearAllMocks());

describe('WorkflowInspector: the other steps', () => {
  it('explains the request, which has no name and cannot be deleted', () => {
    mount(createDefaultWorkflow().nodes[0]!);
    expect(screen.getByText(/Requests enter here/)).toBeDefined();
    expect(document.getElementById('wf-node-name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete step' })).toBeNull();
    expect(tile().querySelector('svg')).not.toBeNull();
  });

  it('renames a step, and swaps the two branches of an If', () => {
    mount({ ...createConditionNode('c'), label: 'Private?' });
    const name = document.getElementById('wf-node-name') as HTMLInputElement;
    expect(name.value).toBe('Private?');
    fireEvent.input(name, { target: { value: 'Internal?' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ label: 'Internal?' });
    fireEvent.click(screen.getByRole('button', { name: 'Swap true and false' }));
    expect(onSwap).toHaveBeenCalledTimes(1);
  });

  it.each<[string, WorkflowNode, boolean, RegExp]>([
    ['Guardrail', createGuardNode('g'), false, /Check the request/],
    ['Guardrail', createGuardNode('g'), true, /Check the answer/],
    ['If', createConditionNode('c'), false, /one branch or the other/],
    ['Restore data', createRestoreNode('r'), true, /Put the masked values back/],
    ['Block', createBlockNode('b'), false, /Stop the request/],
    ['Model', createInferenceNode('m', null), false, /The model that answers/],
    ['Model', createInferenceNode('m', route), false, /The model that answers/],
  ])('shows the settings of a %s step', (kind, node, onAnswer, text) => {
    mount(node, onAnswer);
    expect(screen.getByRole('dialog', { name: kind })).toBeDefined();
    expect(hint()).toMatch(text);
    expect(tile().className).toContain(`wf-inspector__tile--${node.type}`);
    expect(tile().children.length).toBeGreaterThan(0);
    // Only a step with two branches that mean the opposite can swap them.
    expect(screen.queryByRole('button', { name: /^Swap/ }) !== null).toBe(
      node.type === 'condition',
    );
  });

  it('opens the model picker and passes the changes on for a model of its own', () => {
    mount(createInferenceNode('m', route));
    fireEvent.click(document.querySelector('.wf-model-button')!);
    expect(onPickModel).toHaveBeenCalledTimes(1);
    const body = document.querySelector('.wf-inspector__body')!;
    fireEvent.click(body.querySelector('[role="radio"][aria-checked="false"]')!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('passes the changes of a Guardrail step on, and gives it no model to pick', () => {
    mount(createGuardNode('g'));
    expect(document.querySelector('.wf-model-button')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Redact' }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ action: 'redact' });
    expect(onPickModel).not.toHaveBeenCalled();
  });

  it('lists what must be fixed, without the name of the step in front', () => {
    mount(createDecisionNode('d'), false, [
      issue('Decision: choose a decision model'),
      issue('write a question'),
    ]);
    const issues = [...screen.getByRole('list', { name: 'To finish' }).querySelectorAll('li')];
    expect(issues.map((item) => item.textContent)).toEqual([
      'Choose a decision model',
      'Write a question',
    ]);
    expect(screen.queryByRole('list', { name: 'Worth a look' })).toBeNull();
  });

  it('says what is worth a look apart from what must be fixed', () => {
    mount(createGuardNode('g'), false, [], {
      warnings: [
        {
          nodeId: 'g',
          code: 'mask_without_restore',
          message: 'Mask: the answer keeps the placeholders',
        },
      ],
    });
    const notes = screen.getByRole('list', { name: 'Worth a look' });
    expect(notes.textContent).toBe('The answer keeps the placeholders');
    expect(notes.className).toContain('wf-inspector__issues--note');
    expect(screen.queryByRole('list', { name: 'To finish' })).toBeNull();
  });

  it('passes the changes of a Block step on', () => {
    mount(createBlockNode('b'));
    fireEvent.input(document.getElementById('wf-block-message')!, { target: { value: 'No.' } });
    expect(onChange).toHaveBeenLastCalledWith({ message: 'No.' });
  });

  it('says a Block step behind "unsure" holds the request for review', () => {
    mount(createBlockNode('b'), false, [], { afterUnsure: true });
    expect(screen.getByTestId('block-review-note').textContent).toContain('held for review');
  });

  it('saves from its footer, which says when something is not saved', () => {
    const clean = mount(createBlockNode('b'));
    const save = () => screen.getByRole('button', { name: /^Sav/ }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    clean.unmount();
    const dirty = mount(createBlockNode('b'), false, [], { dirty: true });
    expect(screen.getByText('Unsaved changes')).toBeDefined();
    fireEvent.click(save());
    expect(onSave).toHaveBeenCalledTimes(1);
    dirty.unmount();
    mount(createBlockNode('b'), false, [], { dirty: true, saving: true });
    expect(save().textContent).toBe('Saving…');
    expect(save().disabled).toBe(true);
  });

  it('can be saved from the request too, which has nothing else in its footer', () => {
    mount(createDefaultWorkflow().nodes[0]!, false, [], { dirty: true });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDefined();
  });

  it('takes the focus when it opens, keeps it while Tab is pressed, and gives it back', () => {
    const card = document.createElement('button');
    card.dataset.nodeId = 'b';
    document.body.append(card);
    card.focus();
    const { unmount } = mount(createBlockNode('b'));
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    const stops = [
      ...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea'),
    ];
    stops[stops.length - 1]!.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(stops[0]);
    unmount();
    expect(document.activeElement).toBe(card);
    card.remove();
  });

  it('gives the focus to the step it showed when what opened it is gone', async () => {
    const opener = document.createElement('button');
    const card = document.createElement('button');
    card.dataset.nodeId = 'b';
    card.tabIndex = 0;
    document.body.append(opener, card);
    opener.focus();
    const { unmount } = mount(createBlockNode('b'));
    opener.remove();
    unmount();
    await Promise.resolve();
    expect(document.activeElement).toBe(card);
    card.remove();
  });

  it('leaves Escape to a dialog open above it, and to a field that used the key', () => {
    const above = mount(createBlockNode('b'), false, [], { suspended: true });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    above.unmount();
    mount(createBlockNode('b'));
    const used = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    used.preventDefault();
    document.dispatchEvent(used);
    const stopped = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    stopped.stopPropagation();
    document.dispatchEvent(stopped);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('tells the page how wide it is, again when its size changes, and 0 once closed', () => {
    const observed: Array<() => void> = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observed.push(callback);
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(420);
    const { unmount } = mount(createBlockNode('b'));
    expect(onWidth).toHaveBeenLastCalledWith(420);
    width.mockReturnValue(360);
    observed[0]!();
    expect(onWidth).toHaveBeenLastCalledWith(360);
    unmount();
    expect(onWidth).toHaveBeenLastCalledWith(0);
    expect(disconnect).toHaveBeenCalledTimes(1);
    width.mockRestore();
    vi.unstubAllGlobals();
  });

  it('tells its width once where sizes cannot be watched', () => {
    mount(createBlockNode('b'));
    expect(onWidth).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('closes from its button, its backdrop and Escape, and on no other key', () => {
    const { unmount } = mount(createBlockNode('b'));
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(document.querySelector('.wf-drawer-backdrop')!);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
    unmount();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
