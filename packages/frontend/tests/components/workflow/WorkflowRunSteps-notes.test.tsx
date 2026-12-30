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

describe('WorkflowRunSteps: what a run says beside its steps', () => {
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

  it('says in words why the answer was not sent, and what became of a held answer', async () => {
    await mount(record([step({ type: 'start' })], { outcome: 'error', error: 'answer_too_long' }));
    expect(document.querySelector('.wf-steps__error')!.textContent).toBe(
      'The answer was too long to check, so it was not sent.',
    );
    expect(document.querySelector('.wf-steps__note')).toBeNull();
  });

  it('says an answer held for a person is kept, and that a file was not read', async () => {
    await mount(
      record(
        [
          step({ detail: { guardrail: 'presidio', flagged: false, files: 2 } }),
          step({
            type: 'decision',
            phase: 'response',
            output: null,
            detail: { verdict: 'unsure', review: true },
          }),
        ],
        { outcome: 'review', reviewId: 'rev-1' },
      ),
    );
    expect(column('outcome')[0]).toBe('nothing flagged · 2 files or images not read');
    expect(document.querySelector('.wf-steps__note')!.textContent).toBe(
      'The answer is kept until a person lets it out or keeps it back.',
    );
  });

  it('says a request was stopped because it carries a file', async () => {
    await mount(
      record([step({ output: null, detail: { guardrail: 'presidio', files: 1, blocked: true } })], {
        outcome: 'blocked',
      }),
    );
    expect(column('outcome')).toEqual(['Stopped: carries a file or an image']);
    expect(rows()[0]!.classList.contains('wf-steps__row--blocked')).toBe(true);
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
