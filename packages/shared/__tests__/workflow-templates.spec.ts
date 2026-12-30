import { WORKFLOW_NODE_TYPES, workflowPorts, type WorkflowNode } from '../src/workflow';
import { WORKFLOW_DECISION_LIMITS } from '../src/workflow-decision';
import { workflowIssues } from '../src/workflow-issues';
import {
  WORKFLOW_NODE_LABELS,
  createBlockNode,
  createConditionNode,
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

const route = { provider: 'openai', authType: 'api_key' as const, model: 'm' };

describe('workflow templates', () => {
  it.each([
    ['masking', createMaskingWorkflow(), ['request', 'mask', 'model', 'restore']],
    [
      'privacy',
      createPrivacyWorkflow({ standard: null, private: null }),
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

  it('sends the default workflow straight to the routing of the key', () => {
    expect(createDefaultWorkflow().nodes[1]).toMatchObject({ source: 'routing', route: null });
  });

  it('names the model of a step created with one', () => {
    expect(createInferenceNode('m', route)).toMatchObject({ source: 'model', route });
  });
});

describe('createPrivacyWorkflow', () => {
  const other = { ...route, model: 'trusted' };
  const definition = createPrivacyWorkflow({ standard: route, private: other });
  const byId = new Map(definition.nodes.map((node) => [node.id, node]));

  it('sends a conversation already marked private straight to the private model', () => {
    expect(byId.get('already-private')).toMatchObject({
      type: 'condition',
      source: 'metadata',
      key: 'private',
      value: 'true',
      outputs: { true: 'private', false: 'privacy-check' },
    });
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

  it('marks the answer of the private model, and names both models', () => {
    expect(byId.get('private')).toMatchObject({
      source: 'model',
      route: other,
      metadata: { private: 'true' },
    });
    expect(byId.get('standard')).toMatchObject({ source: 'model', route, metadata: {} });
  });

  it('keeps the private step on a model of its own while none is chosen', () => {
    const empty = createPrivacyWorkflow({ standard: null, private: null });
    expect(empty.nodes.find((node) => node.id === 'private')).toMatchObject({
      source: 'model',
      route: null,
    });
    expect(empty.nodes.find((node) => node.id === 'standard')).toMatchObject({
      source: 'routing',
      route: null,
    });
  });
});

describe('workflow steps', () => {
  const created: WorkflowNode[] = [
    startNode('next'),
    createConditionNode('c'),
    createGuardNode('g'),
    createDecisionNode('d'),
    createDecisionNode('e', 'response'),
    createInferenceNode('m', null),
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
      const model = createInferenceNode('m', null);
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
