import {
  WORKFLOW_CONDITION_MAX_RULES,
  WORKFLOW_MAX_NODES,
  findWorkflowNode,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
  type WorkflowNode,
} from '../src/workflow';
import {
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createGuardNode,
  createInferenceNode,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { addTierBranch, createTierWorkflow, type WorkflowTierRef } from '../src/workflow-tiers';

const tier = (id: string, over: Partial<WorkflowTierRef> = {}): WorkflowTierRef => ({
  id,
  name: `Tier ${id}`,
  header_key: 'x-manifest-tier',
  header_value: id,
  ...over,
});
const ifStep = (definition: WorkflowDefinition, id: string): WorkflowConditionNode => {
  const found = findWorkflowNode(definition, id);
  if (found?.type !== 'condition') throw new Error(`"${id}" is not an If step`);
  return found;
};
const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  key: 'x-team',
  value: 'a',
  ...over,
});

/** A chain of Guardrail steps in front of the default route, `count` steps in all. */
const chain = (count: number, ...extra: WorkflowNode[]): WorkflowDefinition => {
  const guards = Array.from({ length: count - 2 - extra.length }, (_, i) => ({
    ...createGuardNode(`g${i}`),
    outputs: { next: `g${i + 1}` },
  }));
  const first = extra[0]?.id ?? 'model';
  if (guards.length > 0) guards[guards.length - 1].outputs.next = first;
  return workflow([
    startNode(guards[0]?.id ?? first),
    ...guards,
    ...extra,
    createInferenceNode('model'),
  ]);
};

describe('addTierBranch: when it cannot or need not add', () => {
  describe('leaves the workflow as it is', () => {
    it('when a model step already uses the tier', () => {
      const definition = createTierWorkflow([tier('a'), tier('b')]);
      expect(addTierBranch(definition, tier('a', { header_value: 'other' }))).toBe(definition);
      const direct = workflow([startNode('t'), createInferenceNode('t', 'a')]);
      expect(addTierBranch(direct, tier('a'))).toBe(direct);
    });

    it('when no model step uses the default route', () => {
      const only = workflow([startNode('t'), createInferenceNode('t', 'other')]);
      expect(addTierBranch(only, tier('a'))).toBe(only);
      // A step nothing leads to is not a route a request can take.
      const orphan = workflow([...only.nodes, createInferenceNode('model')]);
      expect(addTierBranch(orphan, tier('a'))).toBe(orphan);
    });

    it('when the workflow has no room for the If step and the model step', () => {
      const full = chain(WORKFLOW_MAX_NODES - 1);
      expect(full.nodes).toHaveLength(WORKFLOW_MAX_NODES - 1);
      expect(addTierBranch(full, tier('a'))).toBe(full);
      const room = addTierBranch(chain(WORKFLOW_MAX_NODES - 2), tier('a'));
      expect(room.nodes).toHaveLength(WORKFLOW_MAX_NODES);
    });

    it('when the workflow has no room for one more model step', () => {
      const split = {
        ...createConditionNode('if'),
        rules: [rule('b1')],
        outputs: { b1: 'model', else: 'model' },
      };
      const full = chain(WORKFLOW_MAX_NODES, split);
      expect(full.nodes).toHaveLength(WORKFLOW_MAX_NODES);
      expect(addTierBranch(full, tier('a'))).toBe(full);
      const room = addTierBranch(chain(WORKFLOW_MAX_NODES - 1, split), tier('a'));
      expect(room.nodes).toHaveLength(WORKFLOW_MAX_NODES);
      expect(ifStep(room, 'if').rules.map((r) => r.id)).toEqual(['b1', 'b2']);
    });
  });

  it('creates a second If step behind one that is full', () => {
    const rules = Array.from({ length: WORKFLOW_CONDITION_MAX_RULES }, (_, i) => rule(`b${i + 1}`));
    const full: WorkflowConditionNode = {
      ...createConditionNode('route-1'),
      rules,
      outputs: { ...Object.fromEntries(rules.map((r) => [r.id, 'stop'])), else: 'model' },
    };
    const before = workflow([
      startNode('route-1'),
      full,
      createBlockNode('stop'),
      createInferenceNode('model'),
    ]);
    const definition = addTierBranch(before, tier('a'));
    expect(ifStep(definition, 'route-1').rules).toHaveLength(WORKFLOW_CONDITION_MAX_RULES);
    expect(ifStep(definition, 'route-1').outputs.else).toBe('route-2');
    expect(ifStep(definition, 'route-2')).toMatchObject({
      rules: [{ id: 'b1', value: 'a' }],
      outputs: { b1: 'tier-1', else: 'model' },
    });
    // The next tier goes to the If step that has room.
    const next = addTierBranch(definition, tier('b'));
    expect(ifStep(next, 'route-2').rules.map((r) => r.value)).toEqual(['a', 'b']);
    expect(next.nodes.filter((s) => s.type === 'condition')).toHaveLength(2);
  });
});
