import {
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createGuardNode,
  createInferenceNode,
  createMaskingWorkflow,
  createRestoreNode,
  startNode,
  workflow,
  type WorkflowConditionNode,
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
  const cond: WorkflowConditionNode = {
    ...createConditionNode('vip'),
    rules: [
      { ...createConditionRule('gold', 'secret branch'), key: 'x-secret-header', value: 'gold' },
    ],
  };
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
    { ...cond, outputs: { gold: 'private', else: 'pii' } },
    before,
    route,
    { ...createBlockNode('stop'), message: 'secret message' },
    { ...createInferenceNode('private', 'secret-tier-id'), outputs: { next: 'check' } },
    { ...createInferenceNode('standard'), outputs: { next: 'answer' } },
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
    });
    // The masking template has no guardrail yet: it names no service.
    expect(shape.workflows_by_service).toEqual({
      presidio: 1,
      vercel_ai_gateway: 1,
      openai_decisions: 1,
      other: 1,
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
      'secret-tier-id',
      'my-company',
      'made_up',
    ]) {
      expect(text).not.toContain(typed);
    }
  });

  it('reads the failure mode of a guardrail, and only the action of a step without one', () => {
    const guard = (over: Partial<WorkflowGuardNode>): WorkflowGuardNode => ({
      ...createGuardNode('names'),
      outputs: { next: 'model' },
      ...over,
    });
    const ref = { id: 'c-1', provider: 'lakera_guard' as const, timeoutMs: 2000 };
    const flow = (node: WorkflowGuardNode) =>
      workflow([startNode('names'), node, createInferenceNode('model')]);
    // An older draft, saved when the gateway had patterns and a detection model of its own.
    const older = {
      ...guard({ action: 'redact' }),
      detectors: ['email'],
      ai: { onError: 'continue' },
    };

    const shape = shapeWorkflows(
      [
        {
          definition: flow(guard({ guardrail: { ...ref, onError: 'continue' }, action: 'block' })),
        },
        { definition: flow(guard({ guardrail: { ...ref, onError: 'block' }, action: 'block' })) },
        { definition: flow(older) },
      ],
      [],
    );

    expect(shape.workflows_by_trait).toEqual({
      guard_before: 3,
      guard_block: 2,
      guard_redact: 1,
      fail_open: 1,
    });
    expect(shape.workflows_by_service).toEqual({ lakera_guard: 2 });
  });

  it('says how a step before the model reads the request, and never what it reads', () => {
    const ref = {
      id: 'c-1',
      provider: 'lakera_guard' as const,
      timeoutMs: 2000,
      onError: 'block' as const,
    };
    const tagged: WorkflowConditionNode = {
      ...createConditionNode('tier'),
      rules: [
        // Only one rule of the step reads a tag: that is enough for the trait.
        { ...createConditionRule('h'), key: 'x-plan', value: 'pro' },
        {
          ...createConditionRule('t'),
          source: 'tag',
          key: 'secret-tag-name',
          value: 'secret-tag-value',
        },
      ],
      outputs: { h: 'ask', t: 'guard', else: 'ask' },
    };
    const guard: WorkflowGuardNode = {
      ...createGuardNode('guard'),
      guardrail: ref,
      action: 'block',
      reads: 'latest',
      files: 'block',
      outputs: { next: 'ask' },
    };
    const ask: WorkflowDecisionNode = {
      ...createDecisionNode('ask'),
      reads: 'conversation',
      outputs: { yes: null, unsure: null, no: 'model' },
    };
    // On the answer the same settings do nothing: an answer is text, and is read whole.
    const after: WorkflowGuardNode = { ...guard, id: 'after', outputs: { next: 'check' } };
    const check: WorkflowDecisionNode = {
      ...createDecisionNode('check', 'response'),
      reads: 'conversation',
    };
    const flow = (nodes: WorkflowDefinition['nodes']) => ({ definition: workflow(nodes) });
    const model = createInferenceNode('model');

    const shape = shapeWorkflows(
      [
        flow([startNode('tier'), tagged, guard, ask, model]),
        flow([startNode('model'), { ...model, outputs: { next: 'after' } }, after, check]),
        // The defaults: a header or the metadata, the whole conversation, files let through.
        flow([
          startNode('if'),
          { ...createConditionNode('if'), outputs: { b1: 'guard', else: 'ask' } },
          { ...guard, reads: 'conversation', files: 'pass' },
          { ...ask, reads: 'latest' },
          model,
        ]),
        // A step without a guardrail cannot run: its settings are not counted.
        flow([
          startNode('guard'),
          { ...guard, guardrail: null, outputs: { next: 'model' } },
          model,
        ]),
      ],
      [],
    );

    expect(shape.workflows_by_trait).toMatchObject({
      condition: 2,
      condition_tag: 1,
      guard_files_block: 1,
      guard_reads_latest: 1,
      decision_reads_conversation: 1,
      guard_before: 3,
      guard_after: 1,
      decision_before: 2,
      decision_after: 1,
    });
    expect(JSON.stringify(shape)).not.toContain('secret');
  });

  // `own_model` and `several_models` say whether a workflow sends requests anywhere but the
  // key's default route. A custom tier is another model, so one tier step is enough.
  it('tells a workflow that uses a custom tier from one that follows the routing', () => {
    const flow = (...models: WorkflowDefinition['nodes']) => ({
      definition: workflow([
        startNode('if'),
        { ...createConditionNode('if'), outputs: { b1: models[0].id, else: models.at(-1)!.id } },
        ...models,
      ]),
    });

    const shape = shapeWorkflows(
      [
        flow(createInferenceNode('default')),
        flow(createInferenceNode('a'), createInferenceNode('b')),
        flow(createInferenceNode('tier', 'secret-tier-id'), createInferenceNode('default')),
        flow(createInferenceNode('only', 'secret-tier-id')),
      ],
      [],
    );

    expect(shape.workflows_by_trait).toEqual({ condition: 4, own_model: 2, several_models: 3 });
    expect(JSON.stringify(shape)).not.toContain('secret');
  });

  it('no longer has a trait for the checks the gateway did by itself', () => {
    for (const trait of ['guard_service', 'guard_patterns', 'guard_ai']) {
      expect(WORKFLOW_TRAITS).not.toContain(trait);
    }
  });

  it('leaves a decision step without a decision model out of the services', () => {
    const flow = workflow([
      startNode('ask'),
      { ...createDecisionNode('ask'), outputs: { yes: null, unsure: null, no: 'model' } },
      createInferenceNode('model'),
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
      restore: 1,
    });
  });
});

describe('keys of the report', () => {
  it('names a service by its catalogue id, and anything else as other', () => {
    expect(serviceKey('lakera_guard')).toBe('lakera_guard');
    expect(serviceKey('https://internal.example/guard')).toBe('other');
    // A step of a run that named no service, and the name the gateway's own patterns had.
    expect(serviceKey(null)).toBe('other');
    expect(serviceKey(undefined)).toBe('other');
    expect(serviceKey('')).toBe('other');
    expect(serviceKey('builtin')).toBe('other');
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
