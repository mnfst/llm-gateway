import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createBlockNode,
  createClassifierNode,
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  type WorkflowIssue,
  type WorkflowNode,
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
const mount = (node: WorkflowNode, onAnswer = false, issues: WorkflowIssue[] = []) =>
  render(() => (
    <WorkflowInspector
      node={node}
      onAnswer={onAnswer}
      issues={issues}
      models={[]}
      customProviders={[]}
      onChange={onChange}
      onPickModel={onPickModel}
      onSwap={onSwap}
      onDelete={onDelete}
      onClose={onClose}
    />
  ));
const hint = () => document.querySelector('.wf-inspector__hint')!.textContent;
const tile = () => document.querySelector('.wf-inspector__tile')!;
const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

beforeEach(() => vi.clearAllMocks());

describe('WorkflowInspector: a Decision step', () => {
  it('shows the form of the step, with what it does before the model', () => {
    mount(createDecisionNode('d'));
    expect(screen.getByRole('dialog', { name: 'Decision settings' })).toBeDefined();
    expect(document.querySelector('.wf-inspector__kind')!.textContent).toBe('Decision');
    expect(hint()).toContain('branch on its answer');
    expect(tile().className).toContain('wf-inspector__tile--decision');
    expect(tile().querySelector('svg')).not.toBeNull();
    expect(document.getElementById('wf-decision-question')).not.toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Type of answer' })).toBeDefined();
  });

  it('says what the step does after the model', () => {
    mount(createDecisionNode('d', 'response'), true);
    expect(hint()).toContain('hold it for review, or block it');
    expect(screen.queryByRole('radiogroup', { name: 'Type of answer' })).toBeNull();
  });

  it('passes the changes of the form on', () => {
    mount(createDecisionNode('d'));
    fireEvent.input(document.getElementById('wf-decision-question')!, {
      target: { value: 'Risky?' },
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ instructions: 'Risky?' });
  });

  it('never offers to swap its branches, even when it has two', () => {
    mount({
      ...createDecisionNode('d'),
      kind: 'choice',
      choices: [{ value: 'billing', description: '' }],
    });
    expect(screen.queryByRole('button', { name: /^Swap/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete step' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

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
    ['AI check', createClassifierNode('k'), false, /yes\/no questions/],
    ['Restore', createRestoreNode('r'), true, /Put the masked values back/],
    ['Block', createBlockNode('b'), false, /Stop the request/],
    ['Model', createInferenceNode('m', null), false, /The model that answers/],
    ['Model', createInferenceNode('m', route), false, /The model that answers/],
  ])('shows the settings of a %s step', (kind, node, onAnswer, text) => {
    mount(node, onAnswer);
    expect(screen.getByRole('dialog', { name: `${kind} settings` })).toBeDefined();
    expect(hint()).toMatch(text);
    expect(tile().className).toContain(`wf-inspector__tile--${node.type}`);
    expect(tile().children.length).toBeGreaterThan(0);
    // Only a step with two branches that mean the opposite can swap them.
    expect(screen.queryByRole('button', { name: /^Swap/ }) !== null).toBe(
      node.type === 'classifier',
    );
  });

  it.each<[string, WorkflowNode]>([
    [
      'a guardrail that detects names with a model',
      {
        ...createGuardNode('g'),
        ai: { route: null, timeoutMs: 8000, onError: 'block', kinds: ['person'] },
      },
    ],
    ['an AI check', createClassifierNode('k')],
    ['a model of its own', createInferenceNode('m', route)],
  ])('opens the model picker and passes the changes on for %s', (_name, node) => {
    mount(node);
    fireEvent.click(document.querySelector('.wf-model-button')!);
    expect(onPickModel).toHaveBeenCalledTimes(1);
    const body = document.querySelector('.wf-inspector__body')!;
    fireEvent.click(body.querySelector('[role="radio"][aria-checked="false"]')!);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('lists what must be fixed, without the name of the step in front', () => {
    mount(createDecisionNode('d'), false, [
      { nodeId: 'd', message: 'Decision: choose a decision model' },
      { nodeId: 'd', message: 'write a question' },
    ]);
    const issues = [...document.querySelectorAll('.wf-inspector__issues li')];
    expect(issues.map((issue) => issue.textContent)).toEqual([
      'Choose a decision model',
      'Write a question',
    ]);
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
