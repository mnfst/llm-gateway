import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { render, screen, waitFor } from '@solidjs/testing-library';
import type { WorkflowRunResult, WorkflowTraceStep } from 'manifest-shared';

const mockGetRun = vi.fn();
vi.mock('../../../src/services/api/workflow.js', () => ({
  getWorkflowRunOfRequest: (id: string) => mockGetRun(id),
}));

import WorkflowRunSteps from '../../../src/components/workflow/WorkflowRunSteps';

const step = (over: Partial<WorkflowTraceStep>): WorkflowTraceStep => ({
  nodeId: 'n',
  type: 'guard',
  label: '',
  phase: 'request',
  output: 'next',
  durationMs: 12,
  detail: {},
  ...over,
});
const record = (steps: WorkflowTraceStep[], over: Partial<WorkflowRunResult> = {}) => ({
  id: 'run',
  result: {
    steps,
    outcome: 'model',
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    durationMs: 1500,
    error: null,
    ...over,
  },
});
const rows = () => [...document.querySelectorAll<HTMLElement>('.wf-steps__row')];
const column = (name: string) =>
  rows().map((row) => row.querySelector(`.wf-steps__${name}`)!.textContent);
const meta = () => document.querySelector('.wf-steps__meta')!.textContent;
const mount = async (run: unknown) => {
  mockGetRun.mockResolvedValue(run);
  render(() => <WorkflowRunSteps requestId="req-1" />);
  await screen.findByTestId('drawer-workflow-steps');
};

// In braces: a returned function, such as the mock, would run as a teardown.
beforeEach(() => {
  mockGetRun.mockReset();
});

describe('WorkflowRunSteps', () => {
  it('lists what ran before the model, the model, and what ran on the answer', async () => {
    await mount(
      record([
        step({ type: 'start', label: 'Request' }),
        step({ label: 'Mask', detail: { found: 2, action: 'mask' } }),
        step({ type: 'inference', label: 'Main', detail: { source: 'model', model: 'gpt-x' } }),
        step({
          phase: 'response',
          label: 'Safety',
          detail: { guardrail: 'llama_guard', flagged: false },
        }),
        step({ type: 'restore', phase: 'response', label: 'Restore', detail: { restored: 2 } }),
      ]),
    );
    expect(mockGetRun).toHaveBeenCalledExactlyOnceWith('req-1');
    // Each stage is named once, on its first step.
    expect(column('stage')).toEqual(['Before the model', '', 'Model', 'After the model', '']);
    expect(rows().map((row) => row.dataset.stage)).toEqual([
      'before',
      'before',
      'model',
      'after',
      'after',
    ]);
    expect(column('num')).toEqual(['1', '2', '3', '4', '5']);
    expect(column('name')).toEqual(['Request', 'Mask', 'Main', 'Safety', 'Restore']);
    expect(column('kind')).toEqual([
      'Request',
      'Guardrail · Built-in patterns',
      'Model',
      'Guardrail · Llama Guard',
      'Restore',
    ]);
    expect(column('outcome')).toEqual(['', '2 masked', 'gpt-x', 'nothing flagged', '2 restored']);
    expect(meta()).toBe('5 steps · 1.5 s in steps');
    expect(document.querySelector('.wf-steps__error')).toBeNull();
  });

  it('marks the step that refused the request, and the one that failed', async () => {
    await mount(
      record(
        [
          step({ detail: { guardrail: 'lakera_guard', failed: 'timeout' } }),
          step({
            detail: { guardrail: 'llama_guard', flagged: true, categories: 'Hate', blocked: true },
          }),
        ],
        { outcome: 'blocked' },
      ),
    );
    expect(column('outcome')).toEqual(['timeout → let through', 'Hate → blocked']);
    const [failed, blocked] = rows();
    expect(failed!.classList.contains('wf-steps__row--warn')).toBe(true);
    expect(failed!.classList.contains('wf-steps__row--blocked')).toBe(false);
    expect(blocked!.classList.contains('wf-steps__row--blocked')).toBe(true);
    expect(blocked!.classList.contains('wf-steps__row--warn')).toBe(false);
  });

  it('reads a Decision step before the model, and the review its doubt led to', async () => {
    await mount(
      record(
        [
          step({
            type: 'decision',
            label: 'Risky request?',
            output: 'unsure',
            detail: {
              decision: 'vercel_ai_gateway',
              model: 'typesafe-ai/jev',
              verdict: 'unsure',
              probability: 0.52,
            },
          }),
          step({ type: 'block', label: 'Review', output: null }),
        ],
        { outcome: 'review' },
      ),
    );
    expect(column('kind')).toEqual(['Decision · typesafe-ai/jev', 'Block']);
    expect(column('outcome')).toEqual(['Unsure · 52%', 'held for review']);
    const [asked, held] = rows();
    expect(asked!.className).not.toMatch(/--(warn|review|blocked)/);
    expect(held!.classList.contains('wf-steps__row--review')).toBe(true);
    expect(held!.classList.contains('wf-steps__row--warn')).toBe(true);
    expect(held!.classList.contains('wf-steps__row--blocked')).toBe(false);
  });

  it.each([
    [{ verdict: 'no', probability: 0.02 }, 'next', 'Let out · 2%', ''],
    [
      { verdict: 'unsure', probability: 0.52, review: true },
      null,
      'Held for review · 52%',
      'review',
    ],
    [{ verdict: 'yes', probability: 0.99, blocked: true }, null, 'Blocked · 99%', 'blocked'],
    [
      { verdict: 'unsure', failed: 'timeout', review: true },
      null,
      'Could not answer (timeout) · held for review',
      'review',
    ],
  ])('reads a Decision step after the model: %j', async (detail, output, text, tone) => {
    await mount(
      record([
        step({
          type: 'decision',
          phase: 'response',
          output,
          detail: { decision: 'typesafe_jev', model: null, ...detail },
        }),
      ]),
    );
    expect(column('kind')).toEqual(['Decision · Jev']);
    expect(column('name')).toEqual(['Decision']);
    expect(column('outcome')).toEqual([text]);
    expect(rows()[0]!.dataset.stage).toBe('after');
    expect(rows()[0]!.classList.contains('wf-steps__row--review')).toBe(tone === 'review');
    expect(rows()[0]!.classList.contains('wf-steps__row--blocked')).toBe(tone === 'blocked');
  });

  it('shows the time of a step, with its cost when it had one', async () => {
    await mount(
      record(
        [
          step({ durationMs: 900, detail: { found: 0, costUsd: 0.0004 } }),
          step({ durationMs: 0, detail: { found: 0, costUsd: 0 } }),
        ],
        { usage: { calls: 2, inputTokens: 1, outputTokens: 1, costUsd: 0.0004 }, durationMs: 900 },
      ),
    );
    expect(column('time')).toEqual(['$0.00040 · 900 ms', '0 ms']);
    expect(column('name')).toEqual(['Guardrail', 'Guardrail']);
    expect(meta()).toBe('2 steps · steps $0.00040 · 900 ms in steps');
  });

  it('shows a kind of step it does not have by its name and the branch it took', async () => {
    // A run kept from a version that had another kind of step.
    const old = 'classifier' as string as WorkflowTraceStep['type'];
    await mount(
      record([
        step({ type: old, label: 'Off-limits topic?', output: 'no', detail: { score: 0.2 } }),
        step({ type: old, output: 'yes', detail: { failed: 'timeout' } }),
        step({ type: old, phase: 'response', output: null }),
      ]),
    );
    expect(column('stage')).toEqual(['Before the model', '', 'After the model']);
    expect(column('name')).toEqual(['Off-limits topic?', 'classifier', 'classifier']);
    expect(column('kind')).toEqual(['classifier', 'classifier', 'classifier']);
    expect(column('outcome')).toEqual(['no', 'yes', '']);
    expect(rows()[0]!.className).not.toMatch(/--(warn|review|blocked)/);
    expect(rows()[1]!.classList.contains('wf-steps__row--warn')).toBe(true);
  });

  it("names the key's routing, and says why a run broke", async () => {
    await mount(
      record([step({ type: 'inference', detail: { source: 'routing', model: 'gpt-x' } })], {
        outcome: 'error',
        error: 'The workflow did not reach a model.',
      }),
    );
    expect(column('outcome')).toEqual(["This key's routing"]);
    expect(meta()).toBe('1 step · 1.5 s in steps');
    expect(screen.getByText('The workflow did not reach a model.')).toBeDefined();
  });

  it('renders nothing when no workflow ran for the request', async () => {
    mockGetRun.mockResolvedValue(null);
    const { container } = render(() => <WorkflowRunSteps requestId="req-1" />);
    await waitFor(() => expect(mockGetRun).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done));
    expect(container.textContent).toBe('');
  });

  it('renders nothing when the lookup fails', async () => {
    mockGetRun.mockRejectedValue(new Error('offline'));
    const { container } = render(() => <WorkflowRunSteps requestId="req-1" />);
    await waitFor(() => expect(mockGetRun).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done));
    expect(container.textContent).toBe('');
  });

  it('never shows the steps of the previous request while the next ones load', async () => {
    const [id, setId] = createSignal('req-1');
    let resolve!: (run: unknown) => void;
    mockGetRun.mockResolvedValueOnce(record([step({ label: 'First' })]));
    mockGetRun.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    render(() => <WorkflowRunSteps requestId={id()} />);
    await screen.findByText('First');
    setId('req-2');
    expect(mockGetRun).toHaveBeenLastCalledWith('req-2');
    expect(screen.queryByText('First')).toBeNull();
    resolve(record([step({ label: 'Second' })]));
    await screen.findByText('Second');
  });
});
