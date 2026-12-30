import type { WorkflowConditionNode, WorkflowConditionRule, WorkflowNode } from '../src/workflow';
import {
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { setTierTrigger, workflowTierTriggers } from '../src/workflow-tier-triggers';
import { addTierBranch, createTierWorkflow } from '../src/workflow-tiers';

const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id, `Branch ${id}`),
  key: 'x-plan',
  value: 'pro',
  ...over,
});
const condition = (
  id: string,
  rules: [WorkflowConditionRule, string][],
  otherwise: string,
): WorkflowConditionNode => ({
  ...createConditionNode(id),
  rules: rules.map(([r]) => r),
  outputs: { ...Object.fromEntries(rules.map(([r, to]) => [r.id, to])), else: otherwise },
});
const a = createInferenceNode('a', 'tier-a');
const model = createInferenceNode('model');
const TRIGGER = { header_key: 'x-plan', header_value: 'pro' };

describe('workflowTierTriggers: one header must be the whole story', () => {
  it('states the header when the branch is the only way into the only step of the tier', () => {
    const definition = workflow([
      startNode('mask'),
      { ...createGuardNode('mask'), outputs: { next: 'if' } },
      condition('if', [[rule('b1'), 'a']], 'model'),
      a,
      model,
    ]);
    expect([...workflowTierTriggers(definition)]).toEqual([['tier-a', TRIGGER]]);
  });

  it('states none when another step also leads to the model step of the tier', () => {
    const risk = { ...createDecisionNode('risk'), outputs: { yes: 'a', unsure: 'a', no: 'if' } };
    const definition = workflow([
      startNode('risk'),
      risk,
      condition('if', [[rule('b1'), 'a']], 'model'),
      a,
      model,
    ]);
    expect(workflowTierTriggers(definition).size).toBe(0);
  });

  it('states none when two model steps use the tier', () => {
    const second = createInferenceNode('a2', 'tier-a');
    const definition = workflow([
      startNode('if'),
      condition('if', [[rule('b1'), 'a']], 'other'),
      condition('other', [[rule('b1', { key: 'x-team' }), 'a2']], 'model'),
      a,
      second,
      model,
    ]);
    expect(workflowTierTriggers(definition).size).toBe(0);
  });

  it('states none when the If step is itself behind a branch of another one', () => {
    const definition = workflow([
      startNode('outer'),
      condition('outer', [[rule('b1', { key: 'x-team', value: 'legal' }), 'inner']], 'model'),
      condition('inner', [[rule('b1'), 'a']], 'model'),
      a,
      model,
    ]);
    expect(workflowTierTriggers(definition).size).toBe(0);
  });

  it('follows "otherwise" from one If step to the next: both are on the main path', () => {
    const b = createInferenceNode('b', 'tier-b');
    const definition = workflow([
      startNode('first'),
      condition('first', [[rule('b1'), 'a']], 'second'),
      condition('second', [[rule('b1', { value: 'team' }), 'b']], 'model'),
      a,
      b,
      model,
    ]);
    expect([...workflowTierTriggers(definition)]).toEqual([
      ['tier-a', TRIGGER],
      ['tier-b', { header_key: 'x-plan', header_value: 'team' }],
    ]);
  });

  it('stops at a branch that leads nowhere', () => {
    const definition = workflow([
      startNode('if'),
      { ...condition('if', [[rule('b1'), 'a']], 'model'), outputs: { b1: 'a', else: null } },
      a,
    ]);
    expect([...workflowTierTriggers(definition)]).toEqual([['tier-a', TRIGGER]]);
  });
});

describe('setTierTrigger: nothing to change', () => {
  const tier = { id: 'a', name: 'Tier a', header_key: 'x-manifest-tier', header_value: 'a' };

  it('gives the same definition back when the branch already states that header', () => {
    const definition = createTierWorkflow([tier]);
    expect(setTierTrigger(definition, { ...tier, header_key: 'X-Manifest-Tier' })).toBe(definition);
  });

  it('gives a new definition when the value changed', () => {
    const definition = createTierWorkflow([tier]);
    expect(setTierTrigger(definition, { ...tier, header_value: 'b' })).not.toBe(definition);
  });
});

describe('addTierBranch: which step is the default route', () => {
  const tier = { id: 't', name: 'Fast', header_key: 'x-speed', header_value: 'fast' };
  const target = (nodes: WorkflowNode[], id: string, port: string) =>
    nodes.find((node) => node.id === id)?.outputs[port];

  it('branches in front of the step that ends the main path, not one inside a branch', () => {
    const special = createInferenceNode('special');
    const before = workflow([
      startNode('if'),
      condition('if', [[rule('b1'), 'special']], 'model'),
      special,
      model,
    ]);
    const { nodes } = addTierBranch(before, tier);
    const added = nodes.find((node) => node.type === 'inference' && node.tier === 't');
    // The If step that already stands before the main model takes the new branch.
    expect(target(nodes, 'if', 'b2')).toBe(added?.id);
    expect(target(nodes, 'if', 'b1')).toBe('special');
    expect(target(nodes, 'if', 'else')).toBe('model');
  });

  it('falls back to the first step on the default route when the main path ends on a tier', () => {
    const before = workflow([
      startNode('if'),
      condition('if', [[rule('b1'), 'model']], 'a'),
      a,
      model,
    ]);
    const { nodes } = addTierBranch(before, tier);
    const added = nodes.find((node) => node.type === 'inference' && node.tier === 't');
    const inserted = nodes.find((node) => node.type === 'condition' && node.id !== 'if');
    expect(target(nodes, 'if', 'b1')).toBe(inserted?.id);
    expect(inserted?.outputs).toEqual({ b1: added?.id, else: 'model' });
  });
});
