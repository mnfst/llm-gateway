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
