import { WORKFLOW_NODE_TYPES, workflowPorts, type WorkflowNode } from '../src/workflow';
import { matchWorkflowCondition } from '../src/workflow-condition';
import { WORKFLOW_DECISION_LIMITS } from '../src/workflow-decision';
import { workflowIssues } from '../src/workflow-issues';
import {
  WORKFLOW_NODE_LABELS,
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createRestoreNode,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { parseWorkflowDefinition } from '../src/workflow-validate';

describe('workflow templates', () => {
  it.each([
    ['masking', createMaskingWorkflow(), ['request', 'mask', 'model', 'restore']],
    [
      'privacy',
      createPrivacyWorkflow(),
      ['request', 'already-private', 'privacy-check', 'private', 'standard'],
    ],
  ] as const)('builds the steps of %s', (_name, definition, ids) => {
    expect(definition.nodes.map((node) => node.id)).toEqual(ids);
  });

  it('masks and restores around the model, and waits for the guardrail that finds the values', () => {
    const [, mask, model, restore] = createMaskingWorkflow().nodes;
    expect(mask).toEqual({ ...createGuardNode('mask'), outputs: { next: 'model' } });
    expect(mask).toMatchObject({ type: 'guard', guardrail: null, action: 'mask' });
    expect(model).toMatchObject({ type: 'inference', outputs: { next: 'restore' } });
    expect(restore.type).toBe('restore');
  });

  it('creates a Guardrail step with nothing of its own to check with', () => {
    const node = createGuardNode('g');
    expect(Object.keys(node).sort()).toEqual(
      ['action', 'files', 'guardrail', 'id', 'label', 'message', 'outputs', 'reads', 'type'].sort(),
    );
    expect(node).toMatchObject({
      guardrail: null,
      action: 'mask',
      reads: 'conversation',
      files: 'pass',
    });
  });

  it('sends the default workflow straight to the default route of the key', () => {
    expect(createDefaultWorkflow()).toEqual(
      workflow([startNode('model'), createInferenceNode('model')]),
    );
    expect(createDefaultWorkflow().nodes[1]).toMatchObject({ source: 'routing', tier: null });
    expect(workflowIssues(createDefaultWorkflow())).toEqual([]);
  });
});

describe('createInferenceNode', () => {
  it('uses the default route of the key when no tier is named', () => {
    const node = { id: 'm', type: 'inference', label: 'Model', source: 'routing', tier: null };
    expect(createInferenceNode('m')).toEqual({ ...node, metadata: {}, outputs: { next: null } });
    expect(createInferenceNode('m', null)).toEqual(createInferenceNode('m'));
  });

  it('uses the custom tier it is created with', () => {
    expect(createInferenceNode('m', 'tier-1')).toMatchObject({ source: 'tier', tier: 'tier-1' });
  });

  it('gives each step its own metadata and branches', () => {
    const first = createInferenceNode('a');
    first.metadata.private = 'true';
    first.outputs.next = 'elsewhere';
    expect(createInferenceNode('b')).toMatchObject({ metadata: {}, outputs: { next: null } });
  });
});

describe('createConditionNode', () => {
  it('creates an If step with one branch that waits for what it checks, and otherwise', () => {
    expect(createConditionNode('c')).toEqual({
      id: 'c',
      type: 'condition',
      label: 'If',
      rules: [{ id: 'b1', label: '', source: 'header', key: '', operator: 'equals', value: '' }],
      outputs: { b1: null, else: null },
    });
    expect(Object.keys(createConditionNode('c').outputs)).toEqual(['b1', 'else']);
  });

  it('creates a branch under the id and the name it is given', () => {
    expect(createConditionRule('b2')).toEqual({
      id: 'b2',
      label: '',
      source: 'header',
      key: '',
      operator: 'equals',
      value: '',
    });
    expect(createConditionRule('vip', 'VIP')).toMatchObject({ id: 'vip', label: 'VIP' });
  });

  it('gives each step its own rules and branches', () => {
    const first = createConditionNode('a');
    first.rules[0].key = 'x-team';
    first.rules.push(createConditionRule('b2'));
    first.outputs.b1 = 'elsewhere';
    expect(createConditionNode('b')).toEqual({ ...createConditionNode('a'), id: 'b' });
    expect(createConditionNode('b').rules).toHaveLength(1);
  });
});

describe('createPrivacyWorkflow', () => {
  const definition = createPrivacyWorkflow('tier-private');
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));

  it('sends a conversation already marked private straight to the private model', () => {
    const marked = byId.get('already-private');
    expect(marked).toEqual({
      id: 'already-private',
      type: 'condition',
      label: 'Already private?',
      rules: [
        {
          id: 'marked',
          label: 'Marked private',
          source: 'metadata',
          key: 'private',
          operator: 'equals',
          value: 'true',
        },
      ],
      outputs: { marked: 'private', else: 'privacy-check' },
    });
    if (marked?.type !== 'condition') throw new Error('expected an If step');
    const read = (value?: string) => () => value;
    expect(matchWorkflowCondition(marked, read('true'))?.id).toBe('marked');
    expect(matchWorkflowCondition(marked, read('false'))).toBeNull();
    expect(matchWorkflowCondition(marked, read())).toBeNull();
  });

  it('asks a decision model, and sends a yes and a doubt to the private model', () => {
    expect(byId.get('privacy-check')).toEqual({
      ...createDecisionNode('privacy-check'),
      label: 'Private matter?',
      instructions: expect.stringMatching(/^Does the user .+\?$/),
      outputs: { yes: 'private', unsure: 'private', no: 'standard' },
    });
    expect(byId.get('privacy-check')).toMatchObject({ decision: null, kind: 'predicate' });
  });

  it('marks the answer of the private model, which uses the tier it is given', () => {
    expect(byId.get('private')).toEqual({
      ...createInferenceNode('private', 'tier-private'),
      label: 'Private model',
      metadata: { private: 'true' },
    });
    expect(byId.get('standard')).toEqual({
      ...createInferenceNode('standard'),
      label: 'Standard model',
    });
  });

  it('keeps the private step on a tier of its own while none is chosen', () => {
    const empty = createPrivacyWorkflow();
    expect(empty.nodes.find((node) => node.id === 'private')).toMatchObject({
      source: 'tier',
      tier: null,
    });
    expect(empty.nodes.find((node) => node.id === 'standard')).toMatchObject({
      source: 'routing',
      tier: null,
    });
    expect(createPrivacyWorkflow(null)).toEqual(empty);
  });

  it('only waits for its decision model once the private tier is chosen', () => {
    const codes = (tier?: string) =>
      workflowIssues(createPrivacyWorkflow(tier)).map((issue) => `${issue.nodeId}/${issue.code}`);
    expect(codes('tier-private')).toEqual(['privacy-check/missing_decision']);
    expect(codes()).toEqual(['privacy-check/missing_decision', 'private/missing_model']);
  });
});

describe('workflow steps', () => {
  const created: WorkflowNode[] = [
    startNode('next'),
    createConditionNode('c'),
    createGuardNode('g'),
    createDecisionNode('d'),
    createDecisionNode('e', 'response'),
    createInferenceNode('m'),
    createInferenceNode('t', 'tier-1'),
    createRestoreNode('r'),
    createBlockNode('b'),
  ];

  it('names every type of step', () => {
    expect(Object.keys(WORKFLOW_NODE_LABELS)).toEqual([...WORKFLOW_NODE_TYPES]);
    for (const label of Object.values(WORKFLOW_NODE_LABELS)) expect(label).toMatch(/^\S.*\S$/);
    expect(new Set(created.map((node) => node.type))).toEqual(new Set(WORKFLOW_NODE_TYPES));
  });

  it.each(created.slice(1))('creates a $type step with its ports, none connected ($#)', (node) => {
    expect(Object.keys(node.outputs)).toEqual([...workflowPorts(node)]);
    expect(Object.values(node.outputs).every((target) => target === null)).toBe(true);
    expect(node.label).not.toBe('');
  });

  it('starts the request step on the step it is given', () => {
    expect(startNode('first')).toEqual({
      id: 'request',
      type: 'start',
      label: 'Request',
      outputs: { next: 'first' },
    });
    expect(workflow([startNode('first')])).toMatchObject({ version: 1, start: 'request' });
  });
});

describe('createDecisionNode', () => {
  const limits = WORKFLOW_DECISION_LIMITS;

  it('creates a yes/no question on the request, with three branches and no model yet', () => {
    expect(createDecisionNode('d')).toEqual({
      id: 'd',
      type: 'decision',
      label: 'Decision',
      decision: null,
      place: 'request',
      reads: 'latest',
      kind: 'predicate',
      instructions: '',
      yesAt: limits.yesAtDefault,
      noBelow: limits.noBelowDefault,
      choices: [],
      minConfidence: limits.minConfidenceDefault,
      message: '',
      reviewMessage: '',
      outputs: { yes: null, unsure: null, no: null },
    });
    expect(createDecisionNode('d', 'request')).toEqual(createDecisionNode('d'));
  });

  it('leaves room for "unsure" between its default thresholds', () => {
    const { yesAt, noBelow } = createDecisionNode('d');
    expect(noBelow).toBeGreaterThan(0);
    expect(noBelow).toBeLessThan(yesAt);
    expect(yesAt).toBeLessThan(1);
  });

  it('creates a step on the answer with one way on and both of its answers written', () => {
    const node = createDecisionNode('d', 'response');
    expect(node).toMatchObject({ place: 'response', kind: 'predicate', outputs: { next: null } });
    expect(Object.keys(node.outputs)).toEqual(['next']);
    expect(node.message).not.toBe('');
    expect(node.reviewMessage).not.toBe('');
    expect(node.message).not.toBe(node.reviewMessage);
  });

  it('gives each step its own options and branches', () => {
    const first = createDecisionNode('a');
    first.choices.push({ value: 'x', description: '' });
    first.outputs.yes = 'elsewhere';
    expect(createDecisionNode('b')).toMatchObject({ choices: [], outputs: { yes: null } });
  });

  it.each(['request', 'response'] as const)(
    'is saved unchanged on the %s side, and only misses its model and its question',
    (place) => {
      const decision = { ...createDecisionNode('d', place) };
      const model = createInferenceNode('m');
      const block = createBlockNode('b');
      const definition =
        place === 'request'
          ? workflow([
              startNode('d'),
              { ...decision, outputs: { yes: 'b', unsure: 'b', no: 'm' } },
              block,
              model,
            ])
          : workflow([startNode('m'), { ...model, outputs: { next: 'd' } }, decision]);
      const stored: unknown = JSON.parse(JSON.stringify(definition));
      expect(parseWorkflowDefinition(stored)).toEqual({ ok: true, definition });
      expect(workflowIssues(definition).map((issue) => `${issue.nodeId}/${issue.code}`)).toEqual([
        'd/missing_decision',
        'd/missing_question',
      ]);
    },
  );
});
