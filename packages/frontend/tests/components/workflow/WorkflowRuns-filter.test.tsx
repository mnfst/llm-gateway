import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import {
  createTierWorkflow,
  type WorkflowRunRecord,
  type WorkflowRunResult,
  type WorkflowTraceStep,
} from 'manifest-shared';

vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; class?: string; children?: unknown }) => (
    <a href={props.href} class={props.class}>
      {props.children as never}
    </a>
  ),
}));

import WorkflowRuns, { RUNS_SHOWN } from '../../../src/components/workflow/WorkflowRuns';
import { keyRoutes } from '../../../src/services/workflow-route-view';
import { NO_RUN_NAMES, type RunNames } from '../../../src/services/workflow-run-names';
import { headerTier } from '../../services/workflow-route.fixtures';

const onSelect = vi.fn();
const onRefresh = vi.fn();
const onOpenRequest = vi.fn();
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
interface Extra {
  loading?: boolean;
  error?: unknown;
  saved?: boolean;
  names?: RunNames;
  stepIds?: string[];
}
const mount = (
  runs: WorkflowRunRecord[] = RUNS,
  selectedId: string | null = null,
  extra: Extra = {},
) =>
  render(() => (
    <WorkflowRuns
      runs={runs}
      loading={extra.loading ?? false}
      error={extra.error}
      saved={extra.saved ?? true}
      names={extra.names ?? NO_RUN_NAMES}
      selectedId={selectedId}
      stepIds={new Set(extra.stepIds ?? ['n'])}
      requestsHref="/keys/demo/requests"
      onSelect={onSelect}
      onRefresh={onRefresh}
      onOpenRequest={onOpenRequest}
    />
  ));
const rows = () => [...document.querySelectorAll<HTMLElement>('.wf-run')];
const pills = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>('.wf-run__step')];
const texts = (row: HTMLElement) => pills(row).map((pill) => pill.textContent);
const modelOf = (row: HTMLElement) => row.querySelector<HTMLElement>('.wf-run__model')!;
const statusOf = (row: HTMLElement) => row.querySelector<HTMLElement>('.status-badge')!;

beforeEach(() => vi.clearAllMocks());

describe('WorkflowRuns: the filter and the length of the list', () => {
  const filter = (name: string) => screen.getByRole('radio', { name });

  it('shows the requests that ended one way', () => {
    mount();
    expect(screen.getByRole('radiogroup', { name: 'Show' })).toBeDefined();
    expect(screen.queryByRole('radio', { name: 'Failed' })).toBeNull();
    fireEvent.click(filter('Blocked'));
    expect(rows()).toHaveLength(1);
    expect(statusOf(rows()[0]!).textContent).toBe('Blocked');
    fireEvent.click(filter('Held for review'));
    expect(statusOf(rows()[0]!).textContent).toBe('Held for review');
    fireEvent.click(filter('Passed'));
    expect(statusOf(rows()[0]!).textContent).toBe('Passed');
    fireEvent.click(filter('All'));
    expect(rows()).toHaveLength(3);
  });

  it('says so when no request ended that way, and offers "Failed" once one did', () => {
    mount([RUNS[2]!, run('broken', [start], { outcome: 'error', error: 'Broken' })]);
    fireEvent.click(filter('Blocked'));
    expect(screen.getByText('None of the latest requests was blocked.')).toBeDefined();
    fireEvent.click(filter('Held for review'));
    expect(screen.getByText('None of the latest requests was held for review.')).toBeDefined();
    fireEvent.click(filter('Failed'));
    expect(rows()).toHaveLength(1);
    expect(statusOf(rows()[0]!).textContent).toBe('Could not run');
  });

  it('shows the first requests, then the rest on demand', () => {
    const many = Array.from({ length: RUNS_SHOWN + 4 }, (_, index) =>
      run(`run-${index}`, [start, model]),
    );
    mount(many);
    expect(rows()).toHaveLength(RUNS_SHOWN);
    fireEvent.click(screen.getByRole('button', { name: 'Show 4 more' }));
    expect(rows()).toHaveLength(RUNS_SHOWN + 4);
    expect(screen.queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull();
    // Another filter starts from the top of the list again.
    fireEvent.click(screen.getByRole('radio', { name: 'Passed' }));
    expect(rows()).toHaveLength(RUNS_SHOWN);
  });
});

describe('WorkflowRuns: a selected request', () => {
  const detail = () => document.querySelector<HTMLElement>('.wf-run-detail');

  it('lists every step it took under its row, in plain words', () => {
    mount(RUNS, 'held');
    expect(document.querySelectorAll('.wf-run-detail')).toHaveLength(1);
    const names = [...detail()!.querySelectorAll('.wf-steps__name')].map((el) => el.textContent);
    expect(names).toEqual(['Request', 'Risky request?', 'Review']);
    expect(detail()!.textContent).toContain('Nothing was kept for this request');
    expect(detail()!.querySelector('td')!.getAttribute('colspan')).toBe('5');
    // Its steps are all on the canvas: its path is lit there.
    expect(screen.queryByRole('note')).toBeNull();
    // A run of a test, or one whose request is gone, has no request to open.
    expect(screen.queryByRole('button', { name: 'Open request' })).toBeNull();
  });

  it('says a request ran on an earlier version when the canvas no longer has its steps', () => {
    mount(RUNS, 'held', { stepIds: ['other'] });
    expect(screen.getByRole('note').textContent).toContain(
      'This request ran on an earlier version of the steps.',
    );
    expect(detail()!.querySelectorAll('.wf-steps__row')).toHaveLength(3);
  });

  it('opens the request it belongs to', () => {
    const linked = { ...RUNS[2]!, request_id: 'req-9' };
    mount([linked], 'answered');
    fireEvent.click(screen.getByRole('button', { name: 'Open request' }));
    expect(onOpenRequest).toHaveBeenCalledExactlyOnceWith('req-9');
    // Opening it does not let go of the selection.
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('WorkflowRuns: the names of branches and routes', () => {
  const tier = headerTier('tier-1', { name: 'Premium', header_value: 'premium' });
  const definition = createTierWorkflow([tier]);
  const gate = definition.nodes.find((node) => node.type === 'condition')!;
  const [branch] = Object.keys(gate.outputs);
  const names: RunNames = { definition, routes: keyRoutes([], [tier]) };
  const took = (port: string) =>
    step({
      nodeId: gate.id,
      type: 'condition',
      label: 'If',
      output: port,
      detail: { branch: port },
    });

  it('names the branch an If step took and the route that answered', () => {
    const routed = { ...model, detail: { source: 'tier', tier: 'tier-1' } };
    const premium = run('premium', [start, took(branch!), routed], { tier: 'tier-1' });
    const other = run('other', [start, took('else'), model], { tier: null });
    mount([premium, other], 'premium', { names, stepIds: [gate.id, 'n'] });
    expect(texts(rows()[0]!)).toEqual(['If: Premium']);
    expect(modelOf(rows()[0]!).textContent).toBe('Premium');
    expect(texts(rows()[1]!)).toEqual(['If: Otherwise']);
    expect(modelOf(rows()[1]!).textContent).toBe('Default route');
    // The steps listed under the selected request go by the same names.
    const outcomes = [...document.querySelectorAll('.wf-steps__outcome')];
    expect(outcomes.map((element) => element.textContent)).toEqual(['', 'Premium', 'Premium']);
  });

  it('keeps the ids of a branch and a route that are gone', () => {
    mount([run('old', [start, took('b9'), model], { tier: 'tier-9' })], null, { names });
    expect(texts(rows()[0]!)).toEqual(['If: b9']);
    expect(modelOf(rows()[0]!).textContent).toBe('tier-9');
  });
});
