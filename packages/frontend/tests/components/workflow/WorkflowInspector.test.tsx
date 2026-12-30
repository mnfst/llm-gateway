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
import { fakeRoutes, type FakeRoutes } from './workflow-routes.fake';

const onChange = vi.fn();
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
  blocked?: boolean;
  checked?: boolean;
  fake?: FakeRoutes;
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
      agentName="my-key"
      routes={(extra.fake ?? fakeRoutes()).routes}
      lockedTiers={new Set()}
      checked={extra.checked ?? false}
      blocked={extra.blocked ?? false}
      dirty={extra.dirty ?? false}
      saving={extra.saving ?? false}
      suspended={extra.suspended}
      onChange={onChange}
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

beforeEach(() => vi.clearAllMocks());

describe('WorkflowInspector: a Decision step', () => {
  it('shows the form of the step, with what it does before the model', () => {
    mount(createDecisionNode('d'));
    const dialog = screen.getByRole('dialog', { name: 'Decision' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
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

  it('is deleted from its footer', () => {
    mount(createDecisionNode('d'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete step' }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

describe('WorkflowInspector: its width', () => {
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
});
