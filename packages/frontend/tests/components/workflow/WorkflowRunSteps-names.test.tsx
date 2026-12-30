import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import { createTierWorkflow, type WorkflowTraceStep } from 'manifest-shared';
import { headerTier } from '../../services/workflow-route.fixtures';

const mockGetRun = vi.fn();
const mockGetWorkflow = vi.fn();
const mockListTiers = vi.fn();
vi.mock('../../../src/services/api/workflow.js', () => ({
  getWorkflowRunOfRequest: (id: string) => mockGetRun(id),
  getWorkflow: (name: string) => mockGetWorkflow(name),
}));
vi.mock('../../../src/services/api/header-tiers.js', () => ({
  listHeaderTiers: (name: string) => mockListTiers(name),
}));

import WorkflowRunSteps from '../../../src/components/workflow/WorkflowRunSteps';

const tier = headerTier('tier-1', { name: 'Premium', header_value: 'premium' });
/** The steps of a key with one custom tier: an If step that reads its header, and two models. */
const definition = createTierWorkflow([tier]);
const gate = definition.nodes.find((node) => node.type === 'condition')!;
const [branch] = Object.keys(gate.outputs);
const step = (over: Partial<WorkflowTraceStep>): WorkflowTraceStep => ({
  nodeId: gate.id,
  type: 'condition',
  label: '',
  phase: 'request',
  output: branch!,
  durationMs: 1,
  detail: {},
  ...over,
});
const model = (tierId: string | null) =>
  step({
    type: 'inference',
    nodeId: 'm',
    output: 'next',
    detail: { source: 'tier', tier: tierId },
  });
/** A run that took `port` out of the If step, then the route `tierId`. */
const run = (port: string, tierId: string | null) => ({
  id: 'run',
  result: {
    steps: [
      step({ output: port, detail: { matched: port !== 'else', branch: port } }),
      model(tierId),
    ],
    outcome: 'model',
    usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    durationMs: 3,
    error: null,
    tier: tierId,
  },
});
const outcomes = () =>
  [...document.querySelectorAll('.wf-steps__outcome')].map((element) => element.textContent);
const mount = async (found: unknown, agentName?: string | null) => {
  mockGetRun.mockResolvedValue(found);
  render(() => <WorkflowRunSteps requestId="req-1" agentName={agentName} />);
  await screen.findByTestId('drawer-workflow-steps');
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetWorkflow.mockResolvedValue({ saved: true, definition, issues: [], updated_at: null });
  mockListTiers.mockResolvedValue([tier]);
});

describe('WorkflowRunSteps: the names of branches and routes', () => {
  it('names the branch an If step took and the route that answered, as they are called now', async () => {
    await mount(run(branch!, 'tier-1'), 'my-key');
    await vi.waitFor(() => expect(outcomes()).toEqual(['Premium', 'Premium']));
    expect(mockGetWorkflow).toHaveBeenCalledExactlyOnceWith('my-key');
    expect(mockListTiers).toHaveBeenCalledExactlyOnceWith('my-key');
  });

  it('says "Otherwise" and "Default route" for a request no branch matched', async () => {
    await mount(run('else', null), 'my-key');
    await vi.waitFor(() => expect(mockListTiers).toHaveBeenCalled());
    expect(outcomes()).toEqual(['Otherwise', 'Default route']);
  });

  it('keeps the ids of a branch and a route that are gone', async () => {
    await mount(run('b9', 'tier-9'), 'my-key');
    await vi.waitFor(() => expect(mockListTiers).toHaveBeenCalled());
    expect(outcomes()).toEqual(['b9', 'tier-9']);
  });

  it('shows the ids when the steps and the routes of the key cannot be read', async () => {
    mockGetWorkflow.mockRejectedValue(new Error('offline'));
    mockListTiers.mockRejectedValue(new Error('offline'));
    await mount(run(branch!, 'tier-1'), 'my-key');
    await vi.waitFor(() => expect(mockListTiers).toHaveBeenCalled());
    await Promise.resolve();
    expect(outcomes()).toEqual([branch, 'tier-1']);
  });

  it('reads nothing more for a request whose key is not known', async () => {
    await mount(run(branch!, 'tier-1'), null);
    expect(outcomes()).toEqual([branch, 'tier-1']);
    expect(mockGetWorkflow).not.toHaveBeenCalled();
    expect(mockListTiers).not.toHaveBeenCalled();
  });

  it('reads nothing for a request no workflow handled', async () => {
    mockGetRun.mockResolvedValue(null);
    render(() => <WorkflowRunSteps requestId="req-2" agentName="my-key" />);
    await vi.waitFor(() => expect(mockGetRun).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('drawer-workflow-steps')).toBeNull();
    expect(mockGetWorkflow).not.toHaveBeenCalled();
  });
});
