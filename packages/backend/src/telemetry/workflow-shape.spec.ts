import {
  createBlockNode,
  createConditionNode,
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createRestoreNode,
  startNode,
  workflow,
  type WorkflowDecisionNode,
  type WorkflowDefinition,
  type WorkflowGuardNode,
} from 'manifest-shared';
import {
  connectionsByService,
  decisionModelKey,
  failureClass,
  serviceKey,
  shapeWorkflows,
  WORKFLOW_TRAITS,
} from './workflow-shape';

const SECRET_TEXT = 'Is the customer asking about their divorce?';

/** A workflow that uses about everything: services on both sides, a choice, two models. */
function richWorkflow(): WorkflowDefinition {
  const cond = { ...createConditionNode('vip'), key: 'x-secret-header', value: 'gold' };
  const before: WorkflowGuardNode = {
    ...createGuardNode('pii'),
    guardrail: { id: 'c-presidio', provider: 'presidio', timeoutMs: 2000, onError: 'continue' },
    action: 'redact',
    outputs: { next: 'route' },
  };
  const route: WorkflowDecisionNode = {
    ...createDecisionNode('route'),
    kind: 'choice',
    instructions: SECRET_TEXT,
    choices: [
      { value: 'legal', description: 'secret option' },
      { value: 'other', description: '' },
    ],
    decision: { id: 'c-vercel', provider: 'vercel_ai_gateway', model: null, timeoutMs: 3000 },
    outputs: { legal: 'private', other: 'standard', unsure: 'stop' },
  };
  const after: WorkflowDecisionNode = {
    ...createDecisionNode('check', 'response'),
    decision: {
      id: 'c-openai',
      provider: 'openai_decisions',
      model: 'my-company/secret-model',
      timeoutMs: 3000,
    },
    outputs: { next: 'restore' },
  };
  const answerGuard: WorkflowGuardNode = {
    ...createGuardNode('answer'),
    guardrail: { id: 'c-x', provider: 'made_up' as never, timeoutMs: 1000, onError: 'block' },
    action: 'block',
    outputs: { next: null },
  };
  return workflow([
    startNode('vip'),
    { ...cond, outputs: { true: 'private', false: 'pii' } },
    before,
    route,
    { ...createBlockNode('stop'), message: 'secret message' },
    {
      ...createInferenceNode('private', { provider: 'ollama', model: 'm' } as never),
      outputs: { next: 'check' },
    },
    { ...createInferenceNode('standard', null), outputs: { next: 'answer' } },
    after,
    createRestoreNode('restore'),
    answerGuard,
    // Not connected to anything: it is not part of what the workflow does.
    { ...createGuardNode('orphan'), action: 'mask' },
  ]);
}

describe('shapeWorkflows', () => {
  it('counts a workflow once per trait, service and decision model', () => {
    const connections = [
      { id: 'c-presidio', provider: 'presidio', model: null },
      { id: 'c-vercel', provider: 'vercel_ai_gateway', model: 'typesafe-ai/jev' },
    ];
    const shape = shapeWorkflows(
      [{ definition: richWorkflow() }, { definition: createMaskingWorkflow() }],
      connections,
    );

    expect(shape.workflows_by_trait).toEqual({
      condition: 1,
      guard_before: 2,
      guard_redact: 1,
      guard_service: 1,
      fail_open: 1,
      decision_before: 1,
      decision_choice: 1,
      block: 1,
      own_model: 1,
      several_models: 1,
      decision_after: 1,
      decision_predicate: 1,
      restore: 2,
      guard_after: 1,
      guard_block: 1,
      guard_mask: 1,
      guard_patterns: 1,
    });
    expect(shape.workflows_by_service).toEqual({
      presidio: 1,
      vercel_ai_gateway: 1,
      openai_decisions: 1,
      other: 1,
      builtin: 1,
    });
    // The step's own model wins over the connection's; one the catalogue does not name is `other`.
    expect(shape.workflows_by_decision_model).toEqual({ 'typesafe-ai:jev': 1, other: 1 });
  });

  it('only ever answers keys from its fixed lists', () => {
    const shape = shapeWorkflows([{ definition: richWorkflow() }], []);
    const text = JSON.stringify(shape);

    for (const key of Object.keys(shape.workflows_by_trait)) {
      expect(WORKFLOW_TRAITS).toContain(key);
    }
    for (const typed of [
      SECRET_TEXT,
      'secret',
      'x-secret-header',
      'gold',
      'my-company',
      'made_up',
    ]) {
      expect(text).not.toContain(typed);
    }
  });

  it('reads a model detection and its failure mode on a step without a service', () => {
    const guard: WorkflowGuardNode = {
      ...createGuardNode('names'),
      ai: { route: null, kinds: ['person'], timeoutMs: 2000, onError: 'continue' },
      outputs: { next: 'model' },
    };
    const strict = { ...guard, ai: { ...guard.ai!, onError: 'block' as const } };
    const flow = (node: WorkflowGuardNode) =>
      workflow([startNode('names'), node, createInferenceNode('model', null)]);

    const shape = shapeWorkflows([{ definition: flow(guard) }, { definition: flow(strict) }], []);

    expect(shape.workflows_by_trait).toMatchObject({
      guard_ai: 2,
      guard_patterns: 2,
      fail_open: 1,
    });
  });

  it('leaves a decision step without a decision model out of the services', () => {
    const flow = workflow([
      startNode('ask'),
      { ...createDecisionNode('ask'), outputs: { yes: null, unsure: null, no: 'model' } },
      createInferenceNode('model', null),
    ]);

    const shape = shapeWorkflows([{ definition: flow }], []);

    expect(shape.workflows_by_service).toEqual({});
    expect(shape.workflows_by_decision_model).toEqual({});
    expect(shape.workflows_by_trait).toMatchObject({ decision_before: 1 });
  });

  it('skips a definition it cannot read', () => {
    const cyclicOutputs = {
      get next(): string {
        throw new Error('boom');
      },
    };
    const broken = { start: 'a', nodes: [{ id: 'a', type: 'start', outputs: cyclicOutputs }] };
    const shape = shapeWorkflows(
      [
        { definition: null },
        { definition: { nodes: 'no' } },
        { definition: { nodes: [null] } },
        { definition: broken },
        { definition: createMaskingWorkflow() },
      ],
      [],
    );

    expect(shape.workflows_by_trait).toEqual({
      guard_before: 1,
      guard_mask: 1,
      guard_patterns: 1,
      restore: 1,
    });
  });
});

describe('keys of the report', () => {
  it('names a service by its catalogue id, the built-in patterns and anything else', () => {
    expect(serviceKey('lakera_guard')).toBe('lakera_guard');
    expect(serviceKey(null)).toBe('builtin');
    expect(serviceKey('builtin')).toBe('builtin');
    expect(serviceKey('https://internal.example/guard')).toBe('other');
  });

  it('names a decision model only when the catalogue does', () => {
    expect(decisionModelKey('typesafe-ai/jev')).toBe('typesafe-ai:jev');
    expect(decisionModelKey(' Google/Gemini-Decision-2 ')).toBe('google:gemini-decision-2');
    // What a direct connection to the maker suggests.
    expect(decisionModelKey('jev-latest')).toBe('jev-latest');
    expect(decisionModelKey('acme/internal-judge')).toBe('other');
    expect(decisionModelKey('')).toBe('unknown');
    expect(decisionModelKey(undefined)).toBe('unknown');
  });

  it('counts connections by service', () => {
    expect(
      connectionsByService([
        { id: '1', provider: 'presidio', model: null },
        { id: '2', provider: 'presidio', model: null },
        { id: '3', provider: 'typesafe_jev', model: 'jev-latest' },
        { id: '4', provider: 'renamed_since', model: null },
      ]),
    ).toEqual({ presidio: 2, typesafe_jev: 1, other: 1 });
  });

  it('folds a failure token into a class', () => {
    expect(failureClass('timeout')).toBe('timeout');
    expect(failureClass('http_401')).toBe('http_4xx');
    expect(failureClass('http_503')).toBe('http_5xx');
    expect(failureClass('declined')).toBe('error');
  });
});
