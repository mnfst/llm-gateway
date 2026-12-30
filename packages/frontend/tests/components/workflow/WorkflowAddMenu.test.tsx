import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  WORKFLOW_MAX_NODES,
  createBlockNode,
  createInferenceNode,
  type WorkflowNode,
} from 'manifest-shared';
import WorkflowAddMenu, { menuTop } from '../../../src/components/workflow/WorkflowAddMenu';
import type { AddableNodeType } from '../../../src/services/workflow-graph';

const onPick = vi.fn();
const onConnect = vi.fn();
const onDisconnect = vi.fn();
const onClose = vi.fn();
interface Options {
  targets?: WorkflowNode[];
  canDisconnect?: boolean;
  full?: boolean;
  canvasHeight?: number;
}
const mount = (types: AddableNodeType[], options: Options = {}) =>
  render(() => (
    <WorkflowAddMenu
      x={12}
      y={34}
      canvasHeight={options.canvasHeight ?? 600}
      types={types}
      targets={options.targets ?? []}
      canDisconnect={options.canDisconnect ?? false}
      full={options.full ?? false}
      models={[]}
      onPick={onPick}
      onConnect={onConnect}
      onDisconnect={onDisconnect}
      onClose={onClose}
    />
  ));
const OPEN_BRANCH: AddableNodeType[] = ['guard', 'decision', 'condition', 'inference', 'block'];
const titles = () =>
  [...document.querySelectorAll('.wf-menu__title')].map((element) => element.textContent);
const headings = () =>
  [...document.querySelectorAll('.wf-menu__heading')].map((element) => element.textContent);
const item = (name: RegExp) => screen.getByRole('menuitem', { name });
const route = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-x' };

beforeEach(() => vi.clearAllMocks());

describe('WorkflowAddMenu', () => {
  it('offers the given steps in their order, at the given place', () => {
    mount(OPEN_BRANCH);
    expect(headings()).toEqual(['Add a step']);
    expect(titles()).toEqual(['Guardrail', 'Decision', 'If', 'Model', 'Block']);
    expect(screen.getByText('Mask, redact or block sensitive data')).toBeDefined();
    expect(screen.getByText('Branch on metadata, a header or a tag of the key')).toBeDefined();
    const menu = screen.getByRole('menu', { name: 'Add a step' });
    expect(menu.style.left).toBe('12px');
    expect(menu.style.top).toBe('34px');
    expect(menu.style.maxHeight).toBe('584px');
    expect(document.activeElement).toBe(item(/^Guardrail/));
  });

  it.each<[AddableNodeType[], string[]]>([
    [
      ['guard', 'restore'],
      ['Guardrail', 'Restore data'],
    ],
    [['guard'], ['Guardrail']],
  ])('speaks of the answer behind a model: %j', (types, expected) => {
    mount(types);
    expect(headings()).toEqual(['Add a step on the answer']);
    expect(titles()).toEqual(expected);
    expect(screen.getByText('Check the answer, hold it back if flagged')).toBeDefined();
    expect(screen.queryByText('Mask, redact or block sensitive data')).toBeNull();
  });

  it('offers a Decision step after the model, to let the answer out, hold it or block it', () => {
    mount(['guard', 'decision', 'restore']);
    const hint = screen.getByText(
      'Ask a decision model about the answer: let it out, hold it for review, or block it',
    );
    expect(hint.className).toContain('wf-menu__hint--wrap');
    expect(screen.queryByText('Ask a decision model, branch on its answer')).toBeNull();
    expect(document.querySelector('.wf-menu__tile--decision svg')).not.toBeNull();
  });

  it('picks a step', () => {
    mount(OPEN_BRANCH);
    fireEvent.click(item(/^If/));
    expect(onPick).toHaveBeenCalledExactlyOnceWith('condition');
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('sends the branch to a model or a Block step that exists, each said as on the canvas', () => {
    const named = { ...createInferenceNode('m1', route), label: 'Private model', source: 'model' };
    const routed = { ...createInferenceNode('m2', null), label: '' };
    const refuse = { ...createBlockNode('b1'), label: 'Refuse' };
    mount(OPEN_BRANCH, { targets: [named as WorkflowNode, routed, refuse] });
    expect(headings()).toEqual(['Add a step', 'Or send this branch to']);
    expect(titles().slice(5)).toEqual(['Private model', 'Model', 'Refuse']);
    // A model that follows the routing of the key says so: it has no model to choose.
    const existing = screen.getAllByRole('menuitem', { name: /^Model/ })[1]!;
    expect(existing.textContent).toContain("This key's routing");
    expect(item(/^Private model/).textContent).toContain('gpt-x');
    expect(item(/^Refuse/).querySelector('.wf-menu__tile--block')).not.toBeNull();
    fireEvent.click(item(/^Refuse/));
    expect(onConnect).toHaveBeenCalledExactlyOnceWith('b1');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('cuts a branch that leads somewhere', () => {
    mount(['guard'], { canDisconnect: true });
    expect(screen.getByRole('separator')).toBeDefined();
    fireEvent.click(item(/^Disconnect this branch/));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Or send this branch to')).toBeNull();
  });

  it('says why no step can be added once the workflow is full, and still sends a branch elsewhere', () => {
    mount([], { full: true, targets: [createBlockNode('b1')] });
    expect(screen.getByRole('note').textContent).toContain(
      `This workflow has ${WORKFLOW_MAX_NODES} steps`,
    );
    expect(headings()).toEqual(['Send this branch to']);
    expect(document.querySelector('.wf-menu__heading--divided')).toBeNull();
  });

  it('moves between its choices with the arrow keys', () => {
    mount(['guard', 'decision'], { canDisconnect: true });
    const menu = screen.getByRole('menu');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item(/^Decision/));
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(item(/^Disconnect/));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item(/^Guardrail/));
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item(/^Disconnect/));
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item(/^Decision/));
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(item(/^Guardrail/));
    fireEvent.keyDown(menu, { key: 'a' });
    expect(document.activeElement).toBe(item(/^Guardrail/));
  });

  it('closes on Escape and on a press outside, not inside or on another key', () => {
    mount(OPEN_BRANCH);
    fireEvent.keyDown(document, { key: 'ArrowDown' });
    fireEvent.pointerDown(item(/^Block/));
    expect(onClose).not.toHaveBeenCalled();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(escape);
    expect(onClose).toHaveBeenCalledTimes(1);
    // The key is used up: a drawer open behind the menu does not close with it.
    expect(escape.defaultPrevented).toBe(true);
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('gives the focus back to what opened it, and stops listening once it is gone', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const view = mount(OPEN_BRANCH);
    expect(document.activeElement).not.toBe(opener);
    view.unmount();
    expect(document.activeElement).toBe(opener);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
    opener.remove();
  });

  it('leaves the focus alone when what opened it is gone', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const view = mount(OPEN_BRANCH);
    opener.remove();
    view.unmount();
    expect(document.activeElement).not.toBe(opener);
  });
});

describe('menuTop', () => {
  it('keeps a menu where it was opened when it fits', () => {
    expect(menuTop(34, 200, 600)).toBe(34);
  });

  it('moves a menu opened low on the canvas up, so that all of it shows', () => {
    expect(menuTop(500, 200, 600)).toBe(392);
  });

  it('never goes above the top of the canvas', () => {
    expect(menuTop(500, 900, 600)).toBe(8);
  });

  it('is applied to the menu once it is drawn', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
    mount(OPEN_BRANCH, { canvasHeight: 320 });
    expect(screen.getByRole('menu').style.top).toBe('12px');
    height.mockRestore();
  });
});
