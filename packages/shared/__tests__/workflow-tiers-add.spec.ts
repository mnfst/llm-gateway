import {
  findWorkflowNode,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
} from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import {
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { addTierBranch, createTierWorkflow, type WorkflowTierRef } from '../src/workflow-tiers';
import { parseWorkflowDefinition } from '../src/workflow-validate';

const tier = (id: string, over: Partial<WorkflowTierRef> = {}): WorkflowTierRef => ({
  id,
  name: `Tier ${id}`,
  header_key: 'x-manifest-tier',
  header_value: id,
  ...over,
});
const node = (definition: WorkflowDefinition, id: string) => findWorkflowNode(definition, id);
const ifStep = (definition: WorkflowDefinition, id: string): WorkflowConditionNode => {
  const found = node(definition, id);
  if (found?.type !== 'condition') throw new Error(`"${id}" is not an If step`);
  return found;
};
const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  key: 'x-team',
  value: 'a',
  ...over,
});

describe('addTierBranch', () => {
  it('creates the If step when there is none, between the request and the default route', () => {
    const before = createDefaultWorkflow();
    const kept = JSON.stringify(before);
    const definition = addTierBranch(before, tier('a', { name: 'Fast', header_key: 'X-Speed' }));
    expect(definition.nodes.map((step) => step.id)).toEqual([
      'request',
      'model',
      'route-1',
      'tier-1',
    ]);
    expect(node(definition, 'request')?.outputs).toEqual({ next: 'route-1' });
    expect(node(definition, 'route-1')).toEqual({
      id: 'route-1',
      type: 'condition',
      label: 'If',
      rules: [
        {
          id: 'b1',
          label: 'Fast',
          source: 'header',
          key: 'x-speed',
          operator: 'equals',
          value: 'a',
        },
      ],
      outputs: { b1: 'tier-1', else: 'model' },
    });
    expect(node(definition, 'tier-1')).toEqual({
      ...createInferenceNode('tier-1', 'a'),
      label: 'Fast',
    });
    // The workflow it was given is left as it was.
    expect(JSON.stringify(before)).toBe(kept);
  });

  it('adds a branch to the If step that stands before the default route', () => {
    const one = createTierWorkflow([tier('a')]);
    const two = addTierBranch(one, tier('b'));
    expect(two.nodes.map((step) => step.id)).toEqual([
      'request',
      'model',
      'route-1',
      'tier-1',
      'tier-2',
    ]);
    const step = ifStep(two, 'route-1');
    expect(step.rules.map((r) => r.id)).toEqual(['b1', 'b2']);
    expect(step.rules[0]).toBe(ifStep(one, 'route-1').rules[0]);
    expect(step.rules[1]).toMatchObject({ label: 'Tier b', key: 'x-manifest-tier', value: 'b' });
    // The new branch comes before "otherwise", which stays the last one.
    expect(Object.entries(step.outputs)).toEqual([
      ['b1', 'tier-1'],
      ['b2', 'tier-2'],
      ['else', 'model'],
    ]);
    expect(node(two, 'request')?.outputs).toEqual({ next: 'route-1' });
  });

  it('keeps the branches someone made on that If step, and takes an id none of them has', () => {
    const made: WorkflowConditionNode = {
      ...createConditionNode('mine'),
      label: 'Team?',
      rules: [rule('b1'), rule('vip', { source: 'tag', key: 'plan' }), rule('b3')],
      outputs: { b1: 'stop', vip: 'stop', b3: null, else: 'model' },
    };
    const before = workflow([
      startNode('mine'),
      made,
      createBlockNode('stop'),
      createInferenceNode('model'),
    ]);
    const definition = addTierBranch(before, tier('a'));
    const step = ifStep(definition, 'mine');
    expect(definition.nodes.filter((s) => s.type === 'condition')).toHaveLength(1);
    expect(step.label).toBe('Team?');
    expect(step.rules.slice(0, 3)).toEqual(made.rules);
    expect(step.rules[3]).toMatchObject({ id: 'b2', source: 'header', operator: 'equals' });
    expect(Object.entries(step.outputs)).toEqual([
      ['b1', 'stop'],
      ['vip', 'stop'],
      // A branch that was open stays open.
      ['b3', null],
      ['b2', 'tier-1'],
      ['else', 'model'],
    ]);
  });

  it('still runs the steps placed before the default route before the new branch', () => {
    const guarded = workflow([
      startNode('mask'),
      { ...createGuardNode('mask'), outputs: { next: 'model' } },
      createInferenceNode('model'),
    ]);
    const definition = addTierBranch(guarded, tier('a'));
    expect(node(definition, 'request')?.outputs).toEqual({ next: 'mask' });
    expect(node(definition, 'mask')?.outputs).toEqual({ next: 'route-1' });
    expect(node(definition, 'route-1')?.outputs).toEqual({ b1: 'tier-1', else: 'model' });
  });

  it('moves every way into the default route behind the If step', () => {
    const ask = {
      ...createDecisionNode('ask'),
      outputs: { yes: 'stop', unsure: 'model', no: 'model' },
    };
    const before = workflow([
      startNode('ask'),
      ask,
      createBlockNode('stop'),
      createInferenceNode('model'),
    ]);
    const definition = addTierBranch(before, tier('a'));
    expect(node(definition, 'ask')?.outputs).toEqual({
      yes: 'stop',
      unsure: 'route-1',
      no: 'route-1',
    });
    expect(node(definition, 'stop')).toBe(before.nodes[2]);
  });

  it('follows the new model step with the same step as the default one', () => {
    const definition = addTierBranch(createMaskingWorkflow(), tier('a'));
    expect(node(definition, 'model')?.outputs).toEqual({ next: 'restore' });
    expect(node(definition, 'tier-1')?.outputs).toEqual({ next: 'restore' });
    expect(node(definition, 'mask')?.outputs).toEqual({ next: 'route-1' });
    // The answer of both routes is restored, so the only thing missing is still the guardrail.
    expect(workflowIssues(definition).map((issue) => issue.code)).toEqual(['missing_guardrail']);
  });

  it('branches before the step on the default route, not before one that waits for its tier', () => {
    const definition = addTierBranch(createPrivacyWorkflow(), tier('a'));
    expect(node(definition, 'privacy-check')?.outputs).toEqual({
      yes: 'private',
      unsure: 'private',
      no: 'route-1',
    });
    expect(node(definition, 'already-private')?.outputs).toEqual({
      marked: 'private',
      else: 'privacy-check',
    });
    expect(node(definition, 'route-1')?.outputs).toEqual({ b1: 'tier-1', else: 'standard' });
  });

  it('does not use an If step that reaches the default route through one of its rules', () => {
    const made: WorkflowConditionNode = {
      ...createConditionNode('mine'),
      rules: [rule('b1')],
      outputs: { b1: 'model', else: 'stop' },
    };
    const before = workflow([
      startNode('mine'),
      made,
      createBlockNode('stop'),
      createInferenceNode('model'),
    ]);
    const definition = addTierBranch(before, tier('a'));
    expect(ifStep(definition, 'mine')).toMatchObject({
      rules: [{ id: 'b1' }],
      outputs: { b1: 'route-1', else: 'stop' },
    });
    expect(node(definition, 'route-1')?.outputs).toEqual({ b1: 'tier-1', else: 'model' });
  });

  it('takes ids no step has yet', () => {
    const taken = workflow([
      startNode('tier-1'),
      { ...createGuardNode('tier-1'), outputs: { next: 'route-1' } },
      { ...createGuardNode('route-1'), outputs: { next: 'model' } },
      createInferenceNode('model'),
    ]);
    const definition = addTierBranch(taken, tier('a'));
    expect(definition.nodes.map((step) => step.id)).toEqual([
      'request',
      'tier-1',
      'route-1',
      'model',
      'route-2',
      'tier-2',
    ]);
    expect(node(definition, 'route-2')?.outputs).toEqual({ b1: 'tier-2', else: 'model' });
  });

  it('builds a workflow that is saved as it is', () => {
    const definition = [tier('a'), tier('b')].reduce(addTierBranch, createMaskingWorkflow());
    const stored: unknown = JSON.parse(JSON.stringify(definition));
    expect(parseWorkflowDefinition(stored)).toEqual({ ok: true, definition });
  });
});
