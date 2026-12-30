import { describe, expect, it } from 'vitest';
import {
  createConditionNode,
  createConditionRule,
  startNode,
  workflow,
  type WorkflowTraceDetail,
  type WorkflowTraceStep,
} from 'manifest-shared';
import {
  DEFAULT_ROUTE_LABEL,
  NO_RUN_NAMES,
  runBranchName,
  runRouteName,
  runStepRoute,
  type RunNames,
} from '../../src/services/workflow-run-names';
import { customRoute, defaultRoute } from './workflow-route.fixtures';

const gate = {
  ...createConditionNode('gate'),
  rules: [{ ...createConditionRule('b1', 'Premium plan'), key: 'x-plan', value: 'premium' }],
};
const names: RunNames = {
  definition: workflow([startNode('gate'), gate]),
  routes: [defaultRoute(), customRoute('tier-1', { name: 'Premium' })],
};
const step = (
  type: WorkflowTraceStep['type'],
  detail: WorkflowTraceDetail,
  output: string | null = null,
  nodeId = 'gate',
): WorkflowTraceStep => ({
  nodeId,
  type,
  label: 'Step',
  phase: 'request',
  output,
  durationMs: 1,
  detail,
});

describe('runRouteName', () => {
  it('names the route a run took, or keeps the id of one that is gone', () => {
    expect(runRouteName(null, names)).toBe(DEFAULT_ROUTE_LABEL);
    expect(runRouteName('tier-1', names)).toBe('Premium');
    expect(runRouteName('tier-9', names)).toBe('tier-9');
    expect(runRouteName('tier-1', NO_RUN_NAMES)).toBe('tier-1');
  });

  it('reads the route of a Model step from its trace', () => {
    expect(runStepRoute(step('inference', { source: 'tier', tier: 'tier-1' }), names)).toBe(
      'Premium',
    );
    expect(runStepRoute(step('inference', { source: 'routing', tier: null }), names)).toBe(
      DEFAULT_ROUTE_LABEL,
    );
    // A run kept from before routes existed says nothing of a tier.
    expect(runStepRoute(step('inference', {}), names)).toBe(DEFAULT_ROUTE_LABEL);
  });
});

describe('runBranchName', () => {
  it('gives the branch an If step took the name it has today', () => {
    expect(runBranchName(step('condition', { matched: true, branch: 'b1' }), names)).toBe(
      'Premium plan',
    );
    expect(runBranchName(step('condition', { matched: false, branch: 'else' }), names)).toBe(
      'Otherwise',
    );
  });

  it('keeps the id of a branch, or of a step, that is no longer there', () => {
    expect(runBranchName(step('condition', { branch: 'b7' }), names)).toBe('b7');
    expect(runBranchName(step('condition', { branch: 'b1' }, null, 'gone'), names)).toBe('b1');
    expect(runBranchName(step('condition', { branch: 'b1' }), NO_RUN_NAMES)).toBe('b1');
    // "Otherwise" needs no step to be named.
    expect(runBranchName(step('condition', { branch: 'else' }), NO_RUN_NAMES)).toBe('Otherwise');
  });

  it('falls back on the output of the step, and says nothing without one', () => {
    expect(runBranchName(step('condition', {}, 'b1'), names)).toBe('Premium plan');
    expect(runBranchName(step('condition', {}, null), names)).toBeNull();
  });
});
