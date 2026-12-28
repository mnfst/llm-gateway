import {
  WORKFLOW_BOTH_PHASES_NODE_TYPES,
  WORKFLOW_ENDS_ON_RESPONSE,
  WORKFLOW_NODE_TYPES,
  WORKFLOW_PASSTHROUGH_PORT,
  WORKFLOW_PORTS,
  WORKFLOW_RESPONSE_NODE_TYPES,
  evaluateWorkflowCondition,
  findWorkflowNode,
  workflowMetadataHeader,
  workflowPassthroughPort,
  workflowPhaseOf,
  workflowPorts,
  workflowReach,
  type WorkflowDecisionNode,
  type WorkflowNode,
} from '../src/workflow';
import { WORKFLOW_DECISION_PREDICATE_PORTS } from '../src/workflow-decision';
import {
  createBlockNode,
  createClassifierNode,
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createRestoreNode,
  startNode,
} from '../src/workflow-templates';

const choice = (values: string[], over: Partial<WorkflowDecisionNode> = {}) => ({
  ...createDecisionNode('d'),
  kind: 'choice' as const,
  choices: values.map((value) => ({ value, description: '' })),
  ...over,
});
/** One step of every type, and every shape of a Decision step. */
const steps: WorkflowNode[] = [
  startNode('next'),
  createConditionNode('c'),
  createClassifierNode('a'),
  createGuardNode('g'),
  createDecisionNode('d'),
  createDecisionNode('d', 'response'),
  choice(['billing', 'support']),
  choice([]),
  choice(['billing'], { place: 'response' }),
  createInferenceNode('m', null),
  createRestoreNode('r'),
  createBlockNode('b'),
];

describe('workflow step types', () => {
  it('gives every type its ports and its way on', () => {
    expect(Object.keys(WORKFLOW_PORTS)).toEqual([...WORKFLOW_NODE_TYPES]);
    expect(Object.keys(WORKFLOW_PASSTHROUGH_PORT)).toEqual([...WORKFLOW_NODE_TYPES]);
    expect(new Set(steps.map((step) => step.type))).toEqual(new Set(WORKFLOW_NODE_TYPES));
  });

  it.each(WORKFLOW_NODE_TYPES)('carries on from %s through one of its ports', (type) => {
    const ports = WORKFLOW_PORTS[type];
    expect(new Set(ports).size).toBe(ports.length);
    if (ports.length === 0) expect(WORKFLOW_PASSTHROUGH_PORT[type]).toBeNull();
    else expect(ports).toContain(WORKFLOW_PASSTHROUGH_PORT[type]);
  });

  it('lets a guardrail and a decision work on both sides of the model, a Restore only after', () => {
    expect(WORKFLOW_BOTH_PHASES_NODE_TYPES).toEqual(['guard', 'decision']);
    expect(WORKFLOW_RESPONSE_NODE_TYPES).toEqual(['restore']);
  });

  it('ends on the response only after a step with a single way on', () => {
    for (const type of WORKFLOW_ENDS_ON_RESPONSE) expect(WORKFLOW_PORTS[type]).toEqual(['next']);
  });
});

describe('workflowPorts', () => {
  it.each(steps.filter((step) => step.type !== 'decision'))(
    'reads the ports of a $type step from its type',
    (step) => {
      expect(workflowPorts(step)).toBe(WORKFLOW_PORTS[step.type]);
    },
  );

  it('gives a yes/no decision its three branches, the ones of the type', () => {
    expect(workflowPorts(createDecisionNode('d'))).toEqual(['yes', 'unsure', 'no']);
    expect(WORKFLOW_PORTS.decision).toBe(WORKFLOW_DECISION_PREDICATE_PORTS);
  });

  it('gives a choice one branch per option, then unsure', () => {
    expect(workflowPorts(choice(['billing', 'support']))).toEqual(['billing', 'support', 'unsure']);
    expect(workflowPorts(choice([]))).toEqual(['unsure']);
  });

  it('gives a decision on the answer a single way on, whatever it asks', () => {
    expect(workflowPorts(createDecisionNode('d', 'response'))).toEqual(['next']);
    expect(workflowPorts(choice(['billing'], { place: 'response' }))).toEqual(['next']);
  });
});

describe('workflowPassthroughPort', () => {
  it.each(steps.filter((step) => step.type !== 'decision'))(
    'reads the way on of a $type step from its type',
    (step) => {
      expect(workflowPassthroughPort(step)).toBe(WORKFLOW_PASSTHROUGH_PORT[step.type]);
    },
  );

  it('ends the path on a Block step', () => {
    expect(workflowPassthroughPort(createBlockNode('b'))).toBeNull();
  });

  it('carries on through "no" after a yes/no decision: nothing to report', () => {
    expect(workflowPassthroughPort(createDecisionNode('d'))).toBe('no');
  });

  it('carries on through the first option of a choice, and unsure while it has none', () => {
    expect(workflowPassthroughPort(choice(['billing', 'support']))).toBe('billing');
    expect(workflowPassthroughPort(choice([]))).toBe('unsure');
  });

  it('carries on through the only port of a decision on the answer', () => {
    expect(workflowPassthroughPort(createDecisionNode('d', 'response'))).toBe('next');
    expect(workflowPassthroughPort(choice(['billing'], { place: 'response' }))).toBe('next');
  });

  it.each(steps)('names a port the $type step really has ($#)', (step) => {
    const port = workflowPassthroughPort(step);
    if (port === null) expect(workflowPorts(step)).toEqual([]);
    else expect(workflowPorts(step)).toContain(port);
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

  it('follows every branch of a decision to tell what runs before the model', () => {
    const decision = { ...choice(['billing', 'support']), outputs: { billing: 'b', unsure: 'm' } };
    const model = { ...createInferenceNode('m', null), outputs: { next: 'r' } };
    const definition = {
      ...createDefaultWorkflow(),
      nodes: [startNode('d'), decision, createBlockNode('b'), model, createRestoreNode('r')],
    };
    const reach = workflowReach(definition);
    expect([...reach.before]).toEqual(['request', 'd', 'b', 'm']);
    expect([...reach.after]).toEqual(['r']);
  });
});
