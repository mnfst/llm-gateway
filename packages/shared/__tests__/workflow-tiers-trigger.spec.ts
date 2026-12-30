import {
  findWorkflowNode,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
  type WorkflowNode,
} from '../src/workflow';
import {
  createConditionNode,
  createConditionRule,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { createTierWorkflow, type WorkflowTierRef } from '../src/workflow-tiers';
import { setTierTrigger, workflowTierTriggers } from '../src/workflow-tier-triggers';
import { parseWorkflowDefinition } from '../src/workflow-validate';

const tier = (id: string, over: Partial<WorkflowTierRef> = {}): WorkflowTierRef => ({
  id,
  name: `Tier ${id}`,
  header_key: 'x-manifest-tier',
  header_value: id,
  ...over,
});
const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id, `Branch ${id}`),
  key: 'x-plan',
  value: 'pro',
  ...over,
});
/** An If step with these rules, each leading to a step, in front of the default route. */
const routed = (rules: [WorkflowConditionRule, string][], ...extra: WorkflowNode[]) => {
  const step: WorkflowConditionNode = {
    ...createConditionNode('if'),
    rules: rules.map(([r]) => r),
    outputs: { ...Object.fromEntries(rules.map(([r, to]) => [r.id, to])), else: 'model' },
  };
  return workflow([startNode('if'), step, createInferenceNode('model'), ...extra]);
};
const rulesOf = (definition: WorkflowDefinition, id = 'if') => {
  const step = findWorkflowNode(definition, id);
  if (step?.type !== 'condition') throw new Error(`"${id}" is not an If step`);
  return step.rules;
};
const a = createInferenceNode('a', 'tier-a');
const moved = tier('tier-a', { header_key: 'X-Speed', header_value: 'Fast' });

describe('setTierTrigger', () => {
  it('gives the branch of the tier its new header, in lower case, and its new value', () => {
    const before = createTierWorkflow([tier('a'), tier('b')]);
    const kept = JSON.stringify(before);
    const definition = setTierTrigger(
      before,
      tier('a', { header_key: 'X-Speed', header_value: 'Fast' }),
    );
    expect(rulesOf(definition, 'route-1')).toEqual([
      {
        id: 'b1',
        label: 'Tier a',
        source: 'header',
        key: 'x-speed',
        operator: 'equals',
        value: 'Fast',
      },
      {
        id: 'b2',
        label: 'Tier b',
        source: 'header',
        key: 'x-manifest-tier',
        operator: 'equals',
        value: 'b',
      },
    ]);
    expect([...workflowTierTriggers(definition)]).toEqual([
      ['a', { header_key: 'x-speed', header_value: 'Fast' }],
      ['b', { header_key: 'x-manifest-tier', header_value: 'b' }],
    ]);
    // Nothing else moves, and the workflow it was given is left as it was.
    expect(definition.nodes.map((step) => step.outputs)).toEqual(
      before.nodes.map((s) => s.outputs),
    );
    expect(JSON.stringify(before)).toBe(kept);
    const stored: unknown = JSON.parse(JSON.stringify(definition));
    expect(parseWorkflowDefinition(stored)).toEqual({ ok: true, definition });
  });

  it('keeps the name of the branch and its place: only what it checks changes', () => {
    const before = routed(
      [
        [rule('b1', { value: 'x' }), 'model'],
        [rule('vip'), 'a'],
      ],
      a,
    );
    const definition = setTierTrigger(before, moved);
    expect(rulesOf(definition)).toEqual([
      rule('b1', { value: 'x' }),
      { ...rule('vip'), key: 'x-speed', value: 'Fast' },
    ]);
  });

  it.each([
    ['reads the metadata', { source: 'metadata' }],
    ['reads a tag of the key', { source: 'tag' }],
    ['looks for a part of the value', { operator: 'contains' }],
    ['only asks for the header', { operator: 'exists' }],
  ] as const)('leaves alone a branch someone rewrote so that it %s', (_what, over) => {
    const before = routed([[rule('b1', over), 'a']], a);
    expect(setTierTrigger(before, moved)).toBe(before);
  });

  it('changes the branch that still checks a header when another one was rewritten', () => {
    const rewritten = rule('b1', { operator: 'contains', value: 'beta' });
    const before = routed(
      [
        [rewritten, 'a'],
        [rule('b2'), 'a'],
        [rule('b3'), 'b'],
      ],
      a,
      createInferenceNode('b', 'tier-b'),
    );
    const definition = setTierTrigger(before, moved);
    expect(rulesOf(definition)).toEqual([
      rewritten,
      { ...rule('b2'), key: 'x-speed', value: 'Fast' },
      rule('b3'),
    ]);
  });

  it('changes the branch of the tier on every If step that has one', () => {
    const second: WorkflowConditionNode = {
      ...createConditionNode('late'),
      rules: [rule('b1'), rule('b2')],
      outputs: { b1: 'a2', b2: 'model', else: 'model' },
    };
    const first = routed([[rule('b1'), 'a']], a, createInferenceNode('a2', 'tier-a'));
    const nodes = first.nodes.map((step) =>
      step.id === 'if' ? { ...step, outputs: { ...step.outputs, else: 'late' } } : step,
    );
    const definition = setTierTrigger({ ...first, nodes: [...nodes, second] }, moved);
    expect(rulesOf(definition, 'if')).toEqual([{ ...rule('b1'), key: 'x-speed', value: 'Fast' }]);
    // Two rules of two steps share the id "b1": only the one that leads to the tier is the tier's.
    expect(rulesOf(definition, 'late')).toEqual([
      { ...rule('b1'), key: 'x-speed', value: 'Fast' },
      rule('b2'),
    ]);
  });

  it('does not touch a branch that reaches the tier behind another step', () => {
    const guard = { ...createGuardNode('g'), outputs: { next: 'a' } };
    const before = routed([[rule('b1'), 'g']], guard, a);
    expect(setTierTrigger(before, moved)).toBe(before);
  });

  it('answers the same workflow for a tier it does not use', () => {
    const definition = createTierWorkflow([tier('a')]);
    expect(setTierTrigger(definition, tier('gone'))).toBe(definition);
    expect(setTierTrigger(createDefaultWorkflow(), tier('a'))).toEqual(createDefaultWorkflow());
    const direct = workflow([startNode('a'), a]);
    expect(setTierTrigger(direct, moved)).toBe(direct);
  });
});
