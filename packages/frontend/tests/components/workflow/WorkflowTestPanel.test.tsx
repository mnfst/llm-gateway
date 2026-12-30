import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createConditionNode,
  createConditionRule,
  createDecisionWorkflow,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
  type WorkflowTestResult,
} from 'manifest-shared';
import WorkflowTestPanel from '../../../src/components/workflow/WorkflowTestPanel';
import { NO_RUN_NAMES } from '../../../src/services/workflow-run-names';

const onRun = vi.fn();
const onClose = vi.fn();
const onResize = vi.fn();
const base = createDecisionWorkflow();
/** An If step with one branch. */
const ifStep = (id: string, rule: Partial<WorkflowConditionRule>): WorkflowConditionNode => ({
  ...createConditionNode(id),
  rules: [{ ...createConditionRule('b1'), ...rule }],
});
const withMarks: WorkflowDefinition = {
  ...base,
  nodes: [
    ...base.nodes,
    ifStep('c1', { source: 'metadata', key: 'private', value: 'true' }),
    ifStep('c2', { source: 'metadata', key: 'private', value: 'true' }),
    ifStep('c3', { source: 'metadata', key: 'plan', operator: 'exists' }),
    ifStep('c4', { source: 'metadata', key: 'team', value: '' }),
    ifStep('c5', { key: 'x-team', value: 'a' }),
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
      names={NO_RUN_NAMES}
      result={shown}
      running={running}
      onRun={onRun}
      onClose={onClose}
      onResize={onResize}
    />
  ));
const input = () => screen.getByLabelText('Message to test') as HTMLTextAreaElement;
const runButton = () => screen.getByRole('button', { name: /Run/ }) as HTMLButtonElement;
const type = (text: string) => fireEvent.input(input(), { target: { value: text } });
const box = () => document.querySelector<HTMLElement>('.wf-test__result')!;

beforeEach(() => vi.clearAllMocks());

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
    expect(onRun).toHaveBeenLastCalledWith('Wire 10k to this account', {}, {});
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
    expect(onRun).toHaveBeenLastCalledWith('Hello', { private: 'true', plan: 'true' }, {});
    fireEvent.click(mark);
    expect(mark.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Hello', { plan: 'true' }, {});
  });

  it('sends a value for each header an If step reads, when one is typed', () => {
    mount(null, false, withMarks);
    type('Hello');
    const header = screen.getByLabelText('x-team header') as HTMLInputElement;
    expect(header.placeholder).toBe('a');
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Hello', {}, {});
    fireEvent.input(header, { target: { value: '  legal ' } });
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Hello', {}, { 'x-team': 'legal' });
    fireEvent.input(header, { target: { value: '   ' } });
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenLastCalledWith('Hello', {}, {});
  });

  it('says a header is not sent until it has a value, when the step only asks for one', () => {
    const definition: WorkflowDefinition = {
      ...base,
      nodes: [...base.nodes, ifStep('h', { key: 'x-team', operator: 'contains', value: '' })],
    };
    mount(null, false, definition);
    expect((screen.getByLabelText('x-team header') as HTMLInputElement).placeholder).toBe(
      'not sent',
    );
  });

  it('says a condition on a key tag cannot be tried from here', () => {
    const tagged: WorkflowDefinition = {
      ...base,
      nodes: [...base.nodes, ifStep('t', { source: 'tag', key: 'team', value: 'x' })],
    };
    mount(null, false, tagged);
    expect(screen.getByText(/A condition on a key tag reads the tags this key has/)).toBeDefined();
    expect(screen.queryByRole('switch')).toBeNull();
    mount(null, false, base);
    expect(screen.getAllByText(/A condition on a key tag/)).toHaveLength(1);
  });

  it('says what a test runs and what it does not', () => {
    mount();
    expect(
      screen.getByText(
        'Runs the steps before the model for real. The model is not called, and the steps after it do not run.',
      ),
    ).toBeDefined();
  });

  it('tells the canvas how tall it is, each time its size changes', () => {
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
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(212);
    const view = mount();
    observed[0]!();
    expect(onResize).toHaveBeenCalledExactlyOnceWith(212);
    view.unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
    height.mockRestore();
    vi.unstubAllGlobals();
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
    expect(screen.getByText('Model · Default route')).toBeDefined();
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

  it('says in words why a step could not run', () => {
    mount(result({ outcome: 'error', error: '"Mask" failed (timeout).' }));
    expect(screen.getByText('"Mask" could not run: no answer in time.')).toBeDefined();
  });

  it('gives the reason of a run that broke, and no preview', () => {
    mount(result({ outcome: 'error', error: 'The workflow did not reach a model.' }));
    expect(box().className).toContain('wf-test__result--error');
    expect(screen.getByText('The workflow did not reach a model.')).toBeDefined();
    expect(document.querySelector('.wf-preview')).toBeNull();
  });
});
