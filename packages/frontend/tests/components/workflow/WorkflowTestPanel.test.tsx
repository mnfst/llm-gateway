import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createConditionNode,
  createDecisionWorkflow,
  type WorkflowDefinition,
  type WorkflowTestResult,
} from 'manifest-shared';
import WorkflowTestPanel, {
  testableMarks,
} from '../../../src/components/workflow/WorkflowTestPanel';

const onRun = vi.fn();
const onClose = vi.fn();
const base = createDecisionWorkflow();
const withMarks: WorkflowDefinition = {
  ...base,
  nodes: [
    ...base.nodes,
    { ...createConditionNode('c1'), key: 'private', value: 'true' },
    { ...createConditionNode('c2'), key: 'private', value: 'true' },
    { ...createConditionNode('c3'), key: 'plan', operator: 'exists' as const },
    { ...createConditionNode('c4'), key: 'team', value: '' },
    { ...createConditionNode('c5'), source: 'header' as const, key: 'x-team', value: 'a' },
    createConditionNode('c6'),
  ],
};
const result = (over: Partial<WorkflowTestResult> = {}): WorkflowTestResult => ({
  steps: [
    {
      nodeId: 'review',
      type: 'block',
      label: 'Review',
      phase: 'request',
      output: null,
      durationMs: 1,
      detail: {},
    },
  ],
  outcome: 'model',
  inferenceNodeId: 'model',
  route: null,
  blocked: null,
  metadata: {},
  masked: 0,
  restored: 0,
  usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  durationMs: 640,
  error: null,
  preview: null,
  ...over,
});
const mount = (
  shown: WorkflowTestResult | null = null,
  running = false,
  definition: WorkflowDefinition = base,
) =>
  render(() => (
    <WorkflowTestPanel
      definition={definition}
      models={[]}
      result={shown}
      running={running}
      onRun={onRun}
      onClose={onClose}
    />
  ));
const input = () => screen.getByLabelText('Message to test') as HTMLTextAreaElement;
const runButton = () => screen.getByRole('button', { name: /Run/ }) as HTMLButtonElement;
const type = (text: string) => fireEvent.input(input(), { target: { value: text } });
const box = () => document.querySelector<HTMLElement>('.wf-test__result')!;

beforeEach(() => vi.clearAllMocks());

describe('testableMarks', () => {
  it('lists once each mark an If step looks for in the metadata', () => {
    expect(testableMarks(withMarks)).toEqual([
      { key: 'private', value: 'true' },
      { key: 'plan', value: 'true' },
    ]);
    expect(testableMarks(base)).toEqual([]);
  });
});

describe('WorkflowTestPanel: running a test', () => {
  it('runs the message from the button and from Enter, not from Shift+Enter', () => {
    mount();
    expect(runButton().disabled).toBe(true);
    fireEvent.click(runButton());
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onRun).not.toHaveBeenCalled();
    type('  Wire 10k to this account  ');
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Wire 10k to this account', {});
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(input(), { key: 'a' });
    expect(onRun).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onRun).toHaveBeenCalledTimes(2);
  });

  it('waits for the run in progress', () => {
    mount(null, true);
    type('Hello');
    expect(runButton().disabled).toBe(true);
    expect(runButton().textContent).toBe('Running…');
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onRun).not.toHaveBeenCalled();
  });

  it('sends the marks that are switched on', () => {
    mount(null, false, withMarks);
    type('Hello');
    const mark = screen.getByRole('switch', { name: 'Send private=true' });
    fireEvent.click(mark);
    expect(mark.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('switch', { name: 'Send plan=true' }));
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Hello', { private: 'true', plan: 'true' });
    fireEvent.click(mark);
    expect(mark.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Hello', { plan: 'true' });
  });

  it('closes', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Close test' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('WorkflowTestPanel: the result', () => {
  it('shows a request held for review as a warning, with what the caller receives', () => {
    mount(
      result({
        outcome: 'review',
        blocked: { nodeId: 'review', message: 'A person will look at this request.' },
      }),
    );
    expect(box().className).toContain('wf-test__result--review');
    expect(box().className).not.toContain('wf-test__result--blocked');
    expect(screen.getByText('Held for review by Review')).toBeDefined();
    const text = screen.getByText('A person will look at this request.');
    expect(text.className).toContain('wf-preview__text--review');
    expect(text.className).not.toContain('wf-preview__text--blocked');
    expect(screen.getByText('640 ms')).toBeDefined();
  });

  it('shows a refused request as one', () => {
    mount(result({ outcome: 'blocked', blocked: { nodeId: 'review', message: 'Not allowed.' } }));
    expect(box().className).toContain('wf-test__result--blocked');
    expect(screen.getByText('Blocked by Review')).toBeDefined();
    expect(screen.getByText('Not allowed.').className).toContain('wf-preview__text--blocked');
  });

  it('shows what the model receives and what comes back, with the cost of the steps', () => {
    mount(
      result({
        masked: 2,
        restored: 2,
        usage: { calls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0.0003 },
        preview: { sent: 'Email [EMAIL_1]', restored: 'Email jane@acme.com' },
      }),
    );
    expect(box().className).toBe('wf-test__result');
    expect(screen.getByText("Model · Key's routing")).toBeDefined();
    expect(screen.getByText('steps: $0.00030')).toBeDefined();
    expect(screen.getByText('2 masked')).toBeDefined();
    expect(screen.getByText('Email [EMAIL_1]')).toBeDefined();
    expect(screen.getByText('2 restored')).toBeDefined();
    expect(screen.getByText('Email jane@acme.com')).toBeDefined();
  });

  it('shows only what the model receives when nothing was masked', () => {
    mount(result({ preview: { sent: 'Hello', restored: null } }));
    expect(screen.getByText('Hello')).toBeDefined();
    expect(screen.queryByText(/masked/)).toBeNull();
    expect(screen.queryByText(/reaches the caller/)).toBeNull();
  });

  it('gives the reason of a run that broke, and no preview', () => {
    mount(result({ outcome: 'error', error: 'The workflow did not reach a model.' }));
    expect(box().className).toContain('wf-test__result--error');
    expect(screen.getByText('The workflow did not reach a model.')).toBeDefined();
    expect(document.querySelector('.wf-preview')).toBeNull();
  });
});
