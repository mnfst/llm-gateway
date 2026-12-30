import {
  findWorkflowNode,
  type WorkflowConditionNode,
  type WorkflowConditionRule,
  type WorkflowDefinition,
  type WorkflowNode,
} from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import {
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createRestoreNode,
  startNode,
  workflow,
} from '../src/workflow-templates';
import {
  addTierBranch,
  createTierWorkflow,
  removeTierBranch,
  workflowTierIds,
  type WorkflowTierRef,
} from '../src/workflow-tiers';

const tier = (id: string): WorkflowTierRef => ({
  id,
  name: `Tier ${id}`,
  header_key: 'x-manifest-tier',
  header_value: id,
});
const node = (definition: WorkflowDefinition, id: string) => findWorkflowNode(definition, id);
const ids = (definition: WorkflowDefinition) => definition.nodes.map((step) => step.id);
const rule = (id: string, over: Partial<WorkflowConditionRule> = {}): WorkflowConditionRule => ({
  ...createConditionRule(id),
  key: 'x-team',
  value: 'a',
  ...over,
});
/** An If step whose rules lead to these steps. */
const ifStep = (
  id: string,
  targets: Record<string, string>,
  otherwise: string,
): WorkflowConditionNode => ({
  ...createConditionNode(id),
  rules: Object.keys(targets).map((port) => rule(port)),
  outputs: { ...targets, else: otherwise },
});
const model = createInferenceNode('model');
const flow = (...nodes: WorkflowNode[]) => workflow([startNode(nodes[0].id), ...nodes]);

describe('removeTierBranch', () => {
  it('takes the branch and the model step of the tier away, and keeps the others', () => {
    const three = createTierWorkflow([tier('a'), tier('b'), tier('c')]);
    const kept = JSON.stringify(three);
    const definition = removeTierBranch(three, 'b');
    expect(ids(definition)).toEqual(['request', 'model', 'route-1', 'tier-1', 'tier-3']);
    expect(node(definition, 'route-1')).toMatchObject({
      rules: [
        { id: 'b1', value: 'a' },
        { id: 'b3', value: 'c' },
      ],
    });
    expect(node(definition, 'route-1')?.outputs).toEqual({
      b1: 'tier-1',
      b3: 'tier-3',
      else: 'model',
    });
    expect(workflowTierIds(definition)).toEqual(['a', 'c']);
    expect(workflowIssues(definition)).toEqual([]);
    // The workflow it was given is left as it was.
    expect(JSON.stringify(three)).toBe(kept);
  });

  it('undoes what adding the tier did', () => {
    const one = createTierWorkflow([tier('a')]);
    expect(removeTierBranch(addTierBranch(one, tier('b')), 'b')).toEqual(one);
    const masked = createMaskingWorkflow();
    expect(removeTierBranch(addTierBranch(masked, tier('a')), 'a')).toEqual(masked);
  });

  it('takes an If step left without a branch out of the path', () => {
    expect(removeTierBranch(createTierWorkflow([tier('a')]), 'a')).toEqual(createDefaultWorkflow());
    const guarded = flow(
      { ...createGuardNode('mask'), outputs: { next: 'if' } },
      ifStep('if', { b1: 't' }, 'model'),
      createInferenceNode('t', 'a'),
      model,
    );
    const definition = removeTierBranch(guarded, 'a');
    expect(ids(definition)).toEqual(['request', 'mask', 'model']);
    expect(node(definition, 'mask')?.outputs).toEqual({ next: 'model' });
  });

  it('keeps an If step that still has a branch, and what its other branches lead to', () => {
    const before = flow(
      ifStep('if', { b1: 't', b2: 'model' }, 'model'),
      createInferenceNode('t', 'a'),
      model,
    );
    const definition = removeTierBranch(before, 'a');
    expect(node(definition, 'if')).toEqual({
      ...createConditionNode('if'),
      rules: [rule('b2')],
      outputs: { b2: 'model', else: 'model' },
    });
    expect(ids(definition)).toEqual(['request', 'if', 'model']);
  });

  it('leaves a branch that leads nowhere yet where it is', () => {
    const open = { ...ifStep('if', { b1: 't', b2: 'model' }, 'model') };
    open.outputs = { b1: 't', b2: null, else: 'model' };
    const definition = removeTierBranch(flow(open, createInferenceNode('t', 'a'), model), 'a');
    expect(node(definition, 'if')).toMatchObject({ rules: [{ id: 'b2' }] });
    expect(node(definition, 'if')?.outputs).toEqual({ b2: null, else: 'model' });
  });

  it('sends a model step still reached another way to the default route', () => {
    const ask = { ...createDecisionNode('ask'), outputs: { yes: 't', unsure: 'if', no: 'if' } };
    const tiered = { ...createInferenceNode('t', 'a'), label: 'Fast', metadata: { plan: 'fast' } };
    const before = flow(ask, ifStep('if', { b1: 't', b2: 'model' }, 'model'), tiered, model);
    const definition = removeTierBranch(before, 'a');
    expect(node(definition, 't')).toEqual({ ...tiered, source: 'routing', tier: null });
    expect(node(definition, 'ask')?.outputs).toEqual({ yes: 't', unsure: 'if', no: 'if' });
    expect(node(definition, 'if')).toMatchObject({ rules: [{ id: 'b2' }] });
    expect(workflowTierIds(definition)).toEqual([]);
  });

  it('sends a model step the request goes straight to back to the default route', () => {
    const direct = flow(createInferenceNode('t', 'a'));
    expect(removeTierBranch(direct, 'a')).toEqual(flow(createInferenceNode('t')));
  });

  it('keeps a branch that reaches the tier behind another step: that step still has to run', () => {
    const guard = { ...createGuardNode('g'), outputs: { next: 't' } };
    const before = flow(
      ifStep('if', { b1: 'g' }, 'model'),
      guard,
      createInferenceNode('t', 'a'),
      model,
    );
    const definition = removeTierBranch(before, 'a');
    expect(node(definition, 'if')).toBe(before.nodes[1]);
    expect(node(definition, 't')).toMatchObject({ source: 'routing', tier: null });
    expect(ids(definition)).toEqual(['request', 'if', 'g', 't', 'model']);
  });

  it('drops the steps only the removed model step led to', () => {
    const tiered = { ...createInferenceNode('t', 'a'), outputs: { next: 'own' } };
    const shared = { ...model, outputs: { next: 'restore' } };
    const before = flow(
      ifStep('if', { b1: 't', b2: 'model' }, 'model'),
      tiered,
      { ...createRestoreNode('own'), outputs: { next: 'restore' } },
      shared,
      createRestoreNode('restore'),
    );
    expect(ids(removeTierBranch(before, 'a'))).toEqual(['request', 'if', 'model', 'restore']);
  });

  it('takes away every branch of a tier that several model steps use', () => {
    const before = flow(
      ifStep('if', { b1: 't1', b2: 't2', b3: 'other' }, 'model'),
      createInferenceNode('t1', 'a'),
      createInferenceNode('t2', 'a'),
      createInferenceNode('other', 'b'),
      model,
    );
    const definition = removeTierBranch(before, 'a');
    expect(node(definition, 'if')?.outputs).toEqual({ b3: 'other', else: 'model' });
    expect(workflowTierIds(definition)).toEqual(['b']);
  });

  // Good test: an If step without a rule left in the path keeps the workflow from being saved.
  it.each([
    ['in the order of the path', ['first', 'second']],
    ['in the other order', ['second', 'first']],
  ] as const)('takes out two If steps in a row left without a branch, stored %s', (_how, order) => {
    const steps = {
      first: ifStep('first', { b1: 't1' }, 'second'),
      second: ifStep('second', { b1: 't2' }, 'model'),
    };
    const before = workflow([
      startNode('first'),
      ...order.map((id) => steps[id]),
      createInferenceNode('t1', 'a'),
      createInferenceNode('t2', 'a'),
      model,
    ]);
    const definition = removeTierBranch(before, 'a');
    expect(definition).toEqual(createDefaultWorkflow());
    expect(workflowIssues(definition)).toEqual([]);
  });

  it('leaves the path open behind an If step that led nowhere else', () => {
    const open = { ...ifStep('if', { b1: 't' }, 'model'), outputs: { b1: 't', else: null } };
    const definition = removeTierBranch(flow(open, createInferenceNode('t', 'a')), 'a');
    expect(definition.nodes).toEqual([{ ...startNode('x'), outputs: { next: null } }]);
  });

  it('answers the same workflow for a tier no model step uses', () => {
    const definition = createTierWorkflow([tier('a')]);
    expect(removeTierBranch(definition, 'gone')).toBe(definition);
    // A step that names the tier but uses the default route does not use it.
    const back = flow({ ...createInferenceNode('t', 'a'), source: 'routing' as const });
    expect(removeTierBranch(back, 'a')).toBe(back);
  });
});
