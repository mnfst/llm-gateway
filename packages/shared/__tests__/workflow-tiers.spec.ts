import {
  WORKFLOW_CONDITION_MAX_RULES,
  WORKFLOW_MAX_NODES,
  findWorkflowNode,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
} from '../src/workflow';
import { matchWorkflowCondition } from '../src/workflow-condition';
import { workflowIssues } from '../src/workflow-issues';
import {
  createConditionRule,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createPrivacyWorkflow,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { createTierWorkflow, workflowTierIds, type WorkflowTierRef } from '../src/workflow-tiers';
import { workflowTierTriggers } from '../src/workflow-tier-triggers';
import { parseWorkflowDefinition } from '../src/workflow-validate';

const tier = (id: string, over: Partial<WorkflowTierRef> = {}): WorkflowTierRef => ({
  id,
  name: `Tier ${id}`,
  header_key: 'x-manifest-tier',
  header_value: id,
  ...over,
});
const tiers = (count: number) => Array.from({ length: count }, (_, i) => tier(`t${i + 1}`));
const ifSteps = (definition: WorkflowDefinition) =>
  definition.nodes.filter((node): node is WorkflowConditionNode => node.type === 'condition');
/** A workflow that is saved as it is, and that nothing keeps from being saved. */
const expectSound = (definition: WorkflowDefinition) => {
  const stored: unknown = JSON.parse(JSON.stringify(definition));
  expect(parseWorkflowDefinition(stored)).toEqual({ ok: true, definition });
  expect(workflowIssues(definition)).toEqual([]);
};

describe('createTierWorkflow', () => {
  it('sends a key without a custom tier straight to its default route', () => {
    expect(createTierWorkflow([])).toEqual(createDefaultWorkflow());
  });

  it('puts one If step before the default route, with the header of the tier as its branch', () => {
    const definition = createTierWorkflow([tier('a', { name: 'Fast', header_key: 'X-Speed' })]);
    expect(definition).toEqual(
      workflow([
        startNode('route-1'),
        createInferenceNode('model'),
        {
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
        },
        { ...createInferenceNode('tier-1', 'a'), label: 'Fast' },
      ]),
    );
    expectSound(definition);
  });

  it('gives several tiers one branch each on the same If step, in their order', () => {
    const definition = createTierWorkflow([tier('a'), tier('b'), tier('c')]);
    const [step, ...others] = ifSteps(definition);
    expect(others).toEqual([]);
    expect(step.rules.map((rule) => [rule.id, rule.value])).toEqual([
      ['b1', 'a'],
      ['b2', 'b'],
      ['b3', 'c'],
    ]);
    expect(step.outputs).toEqual({ b1: 'tier-1', b2: 'tier-2', b3: 'tier-3', else: 'model' });
    expect(Object.keys(step.outputs)).toEqual(['b1', 'b2', 'b3', 'else']);
    expect(workflowTierIds(definition)).toEqual(['a', 'b', 'c']);
    expect(findWorkflowNode(definition, 'tier-2')).toMatchObject({ source: 'tier', tier: 'b' });
    expectSound(definition);
  });

  // Good test: tiers are checked in their order, so the first of two that both hold must keep winning.
  it('checks the tiers in the order they are given', () => {
    const fast = tier('fast', { header_key: 'x-speed', header_value: 'fast' });
    const team = tier('team', { header_key: 'x-team', header_value: 'a' });
    const headers: Record<string, string> = { 'x-speed': 'fast', 'x-team': 'a' };
    const winner = (order: WorkflowTierRef[]) => {
      const definition = createTierWorkflow(order);
      const [step] = ifSteps(definition);
      const rule = matchWorkflowCondition(step, (_source, key) => headers[key]);
      return findWorkflowNode(definition, step.outputs[rule?.id ?? '']);
    };
    expect(winner([fast, team])).toMatchObject({ tier: 'fast' });
    expect(winner([team, fast])).toMatchObject({ tier: 'team' });
  });

  it('builds a workflow that can be saved for a key with 15 tiers', () => {
    const definition = createTierWorkflow(tiers(15));
    expect(definition.nodes).toHaveLength(18);
    expect(definition.nodes.length).toBeLessThan(WORKFLOW_MAX_NODES);
    expect(ifSteps(definition)).toHaveLength(1);
    expect(workflowTierIds(definition)).toEqual(tiers(15).map((t) => t.id));
    expect(workflowTierTriggers(definition).size).toBe(15);
    expectSound(definition);
  });

  it('carries on with a second If step once the first one is full, still in order', () => {
    const definition = createTierWorkflow(tiers(WORKFLOW_CONDITION_MAX_RULES + 2));
    const [first, second, ...others] = ifSteps(definition);
    expect(others).toEqual([]);
    expect(first.rules).toHaveLength(WORKFLOW_CONDITION_MAX_RULES);
    expect(first.outputs.else).toBe(second.id);
    expect(second.rules.map((rule) => rule.value)).toEqual(['t21', 't22']);
    expect(second.outputs.else).toBe('model');
    expect(workflowTierIds(definition)).toEqual(tiers(22).map((t) => t.id));
    expectSound(definition);
  });

  it('never goes past the size of a workflow: the tiers that do not fit have no branch', () => {
    const definition = createTierWorkflow(tiers(60));
    expect(definition.nodes).toHaveLength(WORKFLOW_MAX_NODES);
    // The request step, the default route and two If steps leave room for 36 tiers.
    expect(workflowTierIds(definition)).toEqual(tiers(36).map((t) => t.id));
    expectSound(definition);
  });
});

describe('workflowTierIds', () => {
  it('finds no tier in a workflow that only uses the default route', () => {
    expect(workflowTierIds(createDefaultWorkflow())).toEqual([]);
  });

  it('lists each tier once, in the order of the steps', () => {
    const steps = [
      createInferenceNode('one', 'b'),
      createInferenceNode('two', 'a'),
      createInferenceNode('three', 'b'),
      createInferenceNode('four'),
    ];
    expect(workflowTierIds(workflow([startNode('one'), ...steps]))).toEqual(['b', 'a']);
  });

  it('leaves out a step that waits for its tier, and one that went back to the default route', () => {
    expect(workflowTierIds(createPrivacyWorkflow())).toEqual([]);
    expect(workflowTierIds(createPrivacyWorkflow('private-tier'))).toEqual(['private-tier']);
    const back = { ...createInferenceNode('m', 'a'), source: 'routing' as const };
    expect(workflowTierIds(workflow([startNode('m'), back]))).toEqual([]);
  });
});

describe('workflowTierTriggers', () => {
  /** An If step whose rules lead to these steps, in front of the default route. */
  const routed = (
    rules: [WorkflowConditionRule, string][],
    ...extra: WorkflowDefinition['nodes']
  ) => {
    const step: WorkflowConditionNode = {
      id: 'if',
      type: 'condition',
      label: 'If',
      rules: rules.map(([rule]) => rule),
      outputs: { ...Object.fromEntries(rules.map(([rule, to]) => [rule.id, to])), else: 'model' },
    };
    return workflow([startNode('if'), step, createInferenceNode('model'), ...extra]);
  };
  const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
    ...createConditionRule(id),
    key: 'x-plan',
    value: 'pro',
    ...over,
  });
  const a = createInferenceNode('a', 'tier-a');

  it('states the header of each tier of the workflow worked out from the tiers', () => {
    const definition = createTierWorkflow([tier('a', { header_key: 'X-Plan' }), tier('b')]);
    expect([...workflowTierTriggers(definition)]).toEqual([
      ['a', { header_key: 'x-plan', header_value: 'a' }],
      ['b', { header_key: 'x-manifest-tier', header_value: 'b' }],
    ]);
  });

  it('reads the header from the one branch that leads to the tier', () => {
    expect([...workflowTierTriggers(routed([[rule('b1'), 'a']], a))]).toEqual([
      ['tier-a', { header_key: 'x-plan', header_value: 'pro' }],
    ]);
  });

  it('has no header to state without a tier, or for a tier no branch leads to', () => {
    expect(workflowTierTriggers(createDefaultWorkflow()).size).toBe(0);
    const direct = workflow([startNode('a'), a]);
    expect(workflowTierIds(direct)).toEqual(['tier-a']);
    expect(workflowTierTriggers(direct).size).toBe(0);
  });

  it('has none for a tier that two branches lead to', () => {
    const two = routed(
      [
        [rule('b1'), 'a'],
        [rule('b2', { value: 'max' }), 'a'],
      ],
      a,
    );
    expect(workflowTierTriggers(two).size).toBe(0);
    // Two model steps on the same tier, one branch each: still two headers.
    const twin = createInferenceNode('a2', 'tier-a');
    const steps = routed(
      [
        [rule('b1'), 'a'],
        [rule('b2', { value: 'max' }), 'a2'],
      ],
      a,
      twin,
    );
    expect(workflowTierTriggers(steps).size).toBe(0);
  });

  it.each([
    ['reads the metadata', { source: 'metadata' }],
    ['reads a tag of the key', { source: 'tag' }],
    ['looks for a part of the value', { operator: 'contains' }],
    ['only asks for the header', { operator: 'exists' }],
    ['names no header', { key: '' }],
    ['compares with nothing', { value: '' }],
  ] as const)('has none for a branch that %s', (_what, over) => {
    expect(workflowTierTriggers(routed([[rule('b1', over), 'a']], a)).size).toBe(0);
  });

  it('does not count a branch that leads nowhere yet', () => {
    const open = routed([[rule('b1'), 'a']], a);
    const step = ifSteps(open)[0];
    step.rules.unshift(rule('b0', { value: 'max' }));
    step.outputs = { b0: null, ...step.outputs };
    expect([...workflowTierTriggers(open)]).toEqual([
      ['tier-a', { header_key: 'x-plan', header_value: 'pro' }],
    ]);
  });

  it('keeps the header of the other tiers when one has none', () => {
    const b = createInferenceNode('b', 'tier-b');
    const definition = routed(
      [
        [rule('b1', { operator: 'contains' }), 'a'],
        [rule('b2'), 'b'],
      ],
      a,
      b,
    );
    expect([...workflowTierTriggers(definition)]).toEqual([
      ['tier-b', { header_key: 'x-plan', header_value: 'pro' }],
    ]);
  });

  it('does not take a branch that reaches the tier behind another step for its header', () => {
    const guard = { ...createGuardNode('g'), outputs: { next: 'a' } };
    const definition = routed([[rule('b1'), 'g']], guard, a);
    expect(workflowTierIds(definition)).toEqual(['tier-a']);
    expect(workflowTierTriggers(definition).size).toBe(0);
  });
});
