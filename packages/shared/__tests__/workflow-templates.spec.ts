import {
  evaluateWorkflowCondition,
  findWorkflowNode,
  workflowMetadataHeader,
  workflowPhaseOf,
  workflowReach,
} from '../src/workflow';
import {
  WORKFLOW_TEMPLATES,
  WORKFLOW_TEMPLATE_IDS,
  createClassifierNode,
  createDefaultWorkflow,
  createInferenceNode,
  createMaskingWorkflow,
  createWorkflowFromTemplate,
} from '../src/workflow-templates';

describe('workflow templates', () => {
  it('describes every template once', () => {
    expect(WORKFLOW_TEMPLATES.map((template) => template.id)).toEqual([...WORKFLOW_TEMPLATE_IDS]);
  });

  it.each([
    ['masking', ['request', 'mask', 'model', 'restore']],
    ['secrets', ['request', 'secrets', 'model']],
    ['topic', ['request', 'topic-check', 'refuse', 'model']],
    ['privacy', ['request', 'already-private', 'privacy-check', 'private', 'standard']],
  ] as const)('builds the steps of %s', (id, ids) => {
    expect(createWorkflowFromTemplate(id).nodes.map((node) => node.id)).toEqual(ids);
  });

  it('sends the default workflow straight to the routing of the key', () => {
    expect(createDefaultWorkflow().nodes[1]).toMatchObject({ source: 'routing', route: null });
  });

  it('names the model of a step created with one', () => {
    const route = { provider: 'openai', authType: 'api_key' as const, model: 'm' };
    expect(createInferenceNode('m', route)).toMatchObject({ source: 'model', route });
  });

  it('gives each step its own copy of the default questions', () => {
    createClassifierNode('a').questions.push('changed');
    expect(createClassifierNode('b').questions).not.toContain('changed');
  });
});

describe('workflow helpers', () => {
  it('finds a step by its id', () => {
    const definition = createDefaultWorkflow();
    expect(findWorkflowNode(definition, 'model')?.type).toBe('inference');
    expect(findWorkflowNode(definition, 'gone')).toBeUndefined();
    expect(findWorkflowNode(definition, null)).toBeUndefined();
  });

  it('builds the header of a metadata key', () => {
    expect(workflowMetadataHeader('Private')).toBe('x-manifest-metadata-private');
  });

  it.each([
    ['equals', ' True ', 'true', true],
    ['equals', 'truest', 'true', false],
    ['contains', 'Team A', 'team', true],
    ['contains', 'anything', ' ', false],
    ['exists', 'x', '', true],
    ['exists', '  ', '', false],
    ['exists', undefined, '', false],
  ] as const)('evaluates %s on %j against %j as %s', (operator, actual, value, expected) => {
    expect(evaluateWorkflowCondition({ operator, value }, actual)).toBe(expected);
  });

  it('tells which steps run on the request and which on the answer', () => {
    const reach = workflowReach(createMaskingWorkflow());
    expect(workflowPhaseOf(reach, 'mask')).toBe('request');
    expect(workflowPhaseOf(reach, 'model')).toBe('request');
    expect(workflowPhaseOf(reach, 'restore')).toBe('response');
  });
});
