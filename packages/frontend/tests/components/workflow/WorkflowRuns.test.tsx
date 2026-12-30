import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import type { WorkflowRunRecord, WorkflowRunResult, WorkflowTraceStep } from 'manifest-shared';
import WorkflowRuns from '../../../src/components/workflow/WorkflowRuns';

const onSelect = vi.fn();
const onRefresh = vi.fn();
const step = (over: Partial<WorkflowTraceStep>): WorkflowTraceStep => ({
  nodeId: 'n',
  type: 'decision',
  label: 'Risky request?',
  phase: 'request',
  output: 'no',
  durationMs: 1,
  detail: {},
  ...over,
});
const run = (
  id: string,
  steps: WorkflowTraceStep[],
  over: Partial<WorkflowRunResult> = {},
): WorkflowRunRecord => ({
  id,
  created_at: new Date().toISOString(),
  request_id: null,
  result: {
    steps,
    outcome: 'model',
    inferenceNodeId: 'model',
    route: null,
    blocked: null,
    metadata: {},
    masked: 0,
    restored: 0,
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    durationMs: 420,
    error: null,
    ...over,
  },
});
const start = step({ type: 'start', label: 'Request', output: 'next' });
const model = step({ type: 'inference', label: 'Model', output: 'next' });
const unsure = step({ output: 'unsure', detail: { verdict: 'unsure', probability: 0.35 } });
const yes = step({ output: 'yes', detail: { verdict: 'yes', probability: 0.98 } });
const no = step({ output: 'no', detail: { verdict: 'no', probability: 0.01 } });
const review = step({ type: 'block', label: 'Review', output: null });
const refuse = step({ type: 'block', label: '', output: null });
const RUNS = [
  run('held', [start, unsure, review], { outcome: 'review' }),
  run('refused', [start, yes, refuse], { outcome: 'blocked' }),
  run('answered', [start, no, model], {
    usage: { calls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0.0002 },
  }),
];
const mount = (runs: WorkflowRunRecord[] = RUNS, selectedId: string | null = null) =>
  render(() => (
    <WorkflowRuns
      runs={runs}
      models={[]}
      selectedId={selectedId}
      onSelect={onSelect}
      onRefresh={onRefresh}
    />
  ));
const rows = () => [...document.querySelectorAll<HTMLElement>('.wf-run')];
const pills = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>('.wf-run__step')];
const texts = (row: HTMLElement) => pills(row).map((pill) => pill.textContent);
const modelOf = (row: HTMLElement) => row.querySelector<HTMLElement>('.wf-run__model')!;
const statusOf = (row: HTMLElement) => row.querySelector<HTMLElement>('.status-badge')!;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowRuns', () => {
  it('says so when no request has gone through the workflow', () => {
    mount([]);
    expect(screen.getByText(/No request has gone through this workflow yet/)).toBeDefined();
    expect(rows()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('reads a request held for review apart from a refused one', () => {
    mount();
    const [held, refused] = rows();
    // Where a run ended is its status, so the Block step gets no chip.
    expect(texts(held!)).toEqual(['Risky request?: Unsure · 35%']);
    expect(pills(held!)[0]!.className).toBe('tag-chip wf-run__step');
    expect(statusOf(held!).textContent).toBe('Held for review');
    expect(statusOf(held!).className).toBe('status-badge status-badge--warning');
    expect(modelOf(held!).textContent).toBe('—');

    expect(texts(refused!)).toEqual(['Risky request?: Yes · 98%']);
    expect(statusOf(refused!).textContent).toBe('Blocked');
    expect(statusOf(refused!).className).toBe('status-badge status-badge--error');
    expect(modelOf(refused!).textContent).toBe('—');
  });

  it('shows the answer of a decision, the model and what the steps cost', () => {
    mount();
    const answered = rows()[2]!;
    // The request and the model say nothing a path needs.
    expect(texts(answered)).toEqual(['Risky request?: No · 1%']);
    expect(statusOf(answered).textContent).toBe('Passed');
    expect(statusOf(answered).className).toBe('status-badge status-badge--ok');
    expect(modelOf(answered).textContent).toBe("Key's routing");
    expect(answered.querySelector('.wf-run__duration')!.textContent).toBe('$0.00020 · 420 ms');
    expect(rows()[0]!.querySelector('.wf-run__duration')!.textContent).toBe('420 ms');
    expect(answered.querySelector('.wf-run__time')!.textContent).toMatch(
      /^[A-Z][a-z]{2} \d{1,2}, \d\d:\d\d:\d\d$/,
    );
  });

  it('tints the step that held or refused an answer', () => {
    const heldAnswer = step({
      phase: 'response',
      output: null,
      detail: { verdict: 'unsure', probability: 0.39, review: true },
    });
    const refusedAnswer = step({
      phase: 'response',
      output: null,
      detail: { verdict: 'yes', probability: 0.98, blocked: true },
    });
    mount([
      run('held', [start, model, heldAnswer], { outcome: 'review' }),
      run('refused', [start, model, refusedAnswer], { outcome: 'blocked' }),
    ]);
    const [held, refused] = rows();
    expect(pills(held!)[0]!.className).toContain('wf-run__step--warn');
    expect(pills(held!)[0]!.className).not.toContain('wf-run__step--blocked');
    expect(pills(refused!)[0]!.className).toContain('wf-run__step--blocked');
  });

  it('says why a workflow could not run', () => {
    mount([
      run('broken', [start], { outcome: 'error', error: 'This workflow is incomplete' }),
      run('silent', [start], { outcome: 'error' }),
    ]);
    const [broken, silent] = rows();
    expect(statusOf(broken!).textContent).toBe('Could not run');
    expect(statusOf(broken!).className).toBe('status-badge status-badge--error');
    expect(modelOf(broken!).textContent).toBe('This workflow is incomplete');
    expect(modelOf(silent!).textContent).toBe('—');
  });

  it('falls back on the branch a step took, or on nothing', () => {
    const taken = step({ type: 'condition', label: 'Private?', output: 'true' });
    const silent = step({ type: 'condition', label: 'Private?', output: null });
    const unnamed = step({ type: 'condition', label: '', output: 'false' });
    mount([run('if', [taken, silent, unnamed])]);
    expect(texts(rows()[0]!)).toEqual(['Private?: true', 'Private?: ', 'condition: false']);
  });

  it('names the branch taken by a kind of step it does not have', () => {
    // A run kept from a version that had another kind of step.
    const old = step({
      type: 'classifier' as string as WorkflowTraceStep['type'],
      label: 'Off-limits topic?',
      detail: { score: 0.1 },
    });
    mount([run('old', [start, old, { ...old, label: '', output: 'yes' }, model])]);
    expect(texts(rows()[0]!)).toEqual(['Off-limits topic?: no', 'classifier: yes']);
    expect(pills(rows()[0]!)[0]!.className).toBe('tag-chip wf-run__step');
  });

  it('selects a request to light its path, and lets go of it', () => {
    mount(RUNS, 'held');
    const [held, refused] = rows();
    expect(held!.getAttribute('aria-selected')).toBe('true');
    expect(held!.className).toContain('msg-row--selected');
    expect(refused!.className).not.toContain('msg-row--selected');
    fireEvent.click(refused!);
    expect(onSelect).toHaveBeenLastCalledWith(RUNS[1]);
    fireEvent.click(held!);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('selects a request from the keyboard', () => {
    mount();
    const [held, refused] = rows();
    fireEvent.keyDown(held!, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(RUNS[0]);
    fireEvent.keyDown(refused!, { key: ' ' });
    expect(onSelect).toHaveBeenLastCalledWith(RUNS[1]);
    fireEvent.keyDown(refused!, { key: 'Tab' });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});
