import { WORKFLOW_NODE_TYPES, workflowPorts, type WorkflowNode } from '../src/workflow';
import { WORKFLOW_DECISION_LIMITS } from '../src/workflow-decision';
import { workflowIssues } from '../src/workflow-issues';
import {
  WORKFLOW_NODE_LABELS,
  createBlockNode,
  createClassifierNode,
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createPrivacyWorkflow,
  createRestoreNode,
  createSecretBlockWorkflow,
  createTopicBlockWorkflow,
  startNode,
  workflow,
} from '../src/workflow-templates';
import { parseWorkflowDefinition } from '../src/workflow-validate';

const route = { provider: 'openai', authType: 'api_key' as const, model: 'm' };

describe('workflow templates', () => {
  it.each([
    ['masking', createMaskingWorkflow(), ['request', 'mask', 'model', 'restore']],
    ['secrets', createSecretBlockWorkflow(), ['request', 'secrets', 'model']],
    ['topic', createTopicBlockWorkflow(null), ['request', 'topic-check', 'refuse', 'model']],
    [
      'privacy',
      createPrivacyWorkflow({ standard: null, private: null, classifier: null }),
      ['request', 'already-private', 'privacy-check', 'private', 'standard'],
    ],
  ] as const)('builds the steps of %s', (_name, definition, ids) => {
    expect(definition.nodes.map((node) => node.id)).toEqual(ids);
  });

  it('sends the default workflow straight to the routing of the key', () => {
    expect(createDefaultWorkflow().nodes[1]).toMatchObject({ source: 'routing', route: null });
  });

  it('names the model of a step created with one', () => {
    expect(createInferenceNode('m', route)).toMatchObject({ source: 'model', route });
  });

  it('gives each step its own copy of the default questions', () => {
    createClassifierNode('a').questions.push('changed');
    expect(createClassifierNode('b').questions).not.toContain('changed');
  });
});

describe('workflow steps', () => {
  const created: WorkflowNode[] = [
    startNode('next'),
    createConditionNode('c'),
    createClassifierNode('a'),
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
