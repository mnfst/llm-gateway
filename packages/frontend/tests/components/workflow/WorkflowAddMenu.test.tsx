import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { createInferenceNode, createRestoreNode, type WorkflowNode } from 'manifest-shared';
import WorkflowAddMenu from '../../../src/components/workflow/WorkflowAddMenu';
import type { AddableNodeType } from '../../../src/services/workflow-graph';

const onPick = vi.fn();
const onConnect = vi.fn();
const onClose = vi.fn();
const mount = (types: AddableNodeType[], connectable: WorkflowNode[] = []) =>
  render(() => (
    <WorkflowAddMenu
      x={12}
      y={34}
      types={types}
      connectable={connectable}
      models={[]}
      onPick={onPick}
      onConnect={onConnect}
      onClose={onClose}
    />
  ));
const OPEN_BRANCH: AddableNodeType[] = ['guard', 'classifier', 'condition', 'inference', 'block'];
const titles = () =>
  [...document.querySelectorAll('.wf-menu__title')].map((element) => element.textContent);
const heading = () => document.querySelector('.wf-menu__heading')!.textContent;
const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

beforeEach(() => vi.clearAllMocks());

describe('WorkflowAddMenu', () => {
  it('offers the given steps in their order, at the given place', () => {
    mount(OPEN_BRANCH);
    expect(heading()).toBe('Add a step');
    expect(titles()).toEqual(['Guardrail', 'AI check', 'If', 'Model', 'Block']);
    expect(screen.getByText('Mask, remove or block sensitive data')).toBeDefined();
    const menu = screen.getByRole('menu', { name: 'Add a step' });
    expect(menu.style.left).toBe('12px');
    expect(menu.style.top).toBe('34px');
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: /^Guardrail/ }));
  });

  it.each<[AddableNodeType[], string[]]>([
    [
      ['guard', 'restore'],
      ['Guardrail', 'Restore data'],
    ],
    [['guard'], ['Guardrail']],
  ])('speaks of the answer behind a model: %j', (types, expected) => {
    mount(types);
    expect(heading()).toBe('Add a step on the answer');
    expect(titles()).toEqual(expected);
    expect(screen.getByText('Check the answer, hold it back if flagged')).toBeDefined();
    expect(screen.queryByText('Mask, remove or block sensitive data')).toBeNull();
  });

  it('offers a Decision step before the model, to branch on its answer', () => {
    mount(['guard', 'decision', 'classifier', 'condition']);
    expect(titles()).toEqual(['Guardrail', 'Decision', 'AI check', 'If']);
    expect(screen.getByText('Ask a decision model, branch on its answer')).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: /^Decision/ }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith('decision');
  });

  it('offers a Decision step after the model, to let the answer out, hold it or block it', () => {
    mount(['guard', 'decision', 'restore']);
    expect(heading()).toBe('Add a step on the answer');
    expect(titles()).toEqual(['Guardrail', 'Decision', 'Restore data']);
    const hint = screen.getByText(
      'Ask a decision model about the answer: let it out, hold it for review, or block it',
    );
    expect(hint.className).toContain('wf-menu__hint--wrap');
    expect(screen.queryByText('Ask a decision model, branch on its answer')).toBeNull();
    expect(document.querySelector('.wf-menu__tile--decision svg')).not.toBeNull();
  });

  it('picks a step', () => {
    mount(OPEN_BRANCH);
    fireEvent.click(screen.getByRole('menuitem', { name: /^AI check/ }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith('classifier');
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('sends an open branch to an existing model', () => {
    const named = { ...createInferenceNode('m1', route), label: 'Private model' };
    const unnamed = { ...createInferenceNode('m2', route), label: '' };
    mount(OPEN_BRANCH, [named, unnamed, createRestoreNode('r')]);
    expect(screen.getByText('Or send to an existing model')).toBeDefined();
    expect(titles().slice(5)).toEqual(['Private model', 'Model', 'Restore data']);
    expect(screen.getAllByText('gpt-x')).toHaveLength(2);
    fireEvent.click(screen.getByRole('menuitem', { name: /^Private model/ }));
    expect(onConnect).toHaveBeenCalledExactlyOnceWith('m1');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('offers no existing model where a branch cannot end', () => {
    mount(['guard', 'classifier', 'condition'], [createInferenceNode('m1', route)]);
    expect(screen.queryByText('Or send to an existing model')).toBeNull();
  });

  it('closes on Escape and on a press outside, not inside or on another key', () => {
    mount(OPEN_BRANCH);
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    fireEvent.pointerDown(screen.getByRole('menuitem', { name: /^Block/ }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('stops listening once it is gone', () => {
    mount(OPEN_BRANCH).unmount();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
  });
});
