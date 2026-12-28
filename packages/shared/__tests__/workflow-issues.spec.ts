import { GUARDRAIL_PROVIDERS, type GuardrailProviderId } from '../src/guardrails';
import type { ModelRoute } from '../src/model-route';
import type {
  WorkflowDefinition,
  WorkflowGuardNode,
  WorkflowGuardrailRef,
  WorkflowNode,
} from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import { createWorkflowFromTemplate } from '../src/workflow-template-list';
import {
  createBlockNode,
  createClassifierNode,
  createConditionNode,
  createGuardNode,
  createInferenceNode,
  createPrivacyWorkflow,
  createRestoreNode,
  createTopicBlockWorkflow,
} from '../src/workflow-templates';

const route: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'm' };
const flow = (...nodes: WorkflowNode[]): WorkflowDefinition => ({
  version: 1,
  start: 'request',
  nodes: [
    { id: 'request', type: 'start', label: '', outputs: { next: nodes[0]?.id ?? null } },
    ...nodes,
  ],
});
const codes = (definition: WorkflowDefinition) =>
  workflowIssues(definition).map(({ nodeId, port, code }) => `${nodeId}/${port}/${code}`);
const model = createInferenceNode('m', null);

describe('workflowIssues', () => {
  it.each(['masking', 'secrets'] as const)('finds none in the template %s', (id) => {
    expect(workflowIssues(createWorkflowFromTemplate(id))).toEqual([]);
  });

  it('asks for the models of the templates that need one, and is happy with them', () => {
    expect(codes(createWorkflowFromTemplate('topic'))).toEqual(['topic-check/null/missing_model']);
    expect(codes(createWorkflowFromTemplate('privacy'))).toEqual([
      'privacy-check/null/missing_model',
      'private/null/missing_model',
    ]);
    expect(codes(createTopicBlockWorkflow(route))).toEqual([]);
    const routes = { standard: route, private: route, classifier: route };
    expect(codes(createPrivacyWorkflow(routes))).toEqual([]);
  });

  it('reports branches that lead nowhere, naming the step by its type without a label', () => {
    expect(workflowIssues(flow())).toEqual([
      {
        nodeId: 'request',
        port: 'next',
        code: 'dangling_output',
        message: 'Request: add a step after it',
      },
    ]);
    const node = { ...createConditionNode('c'), key: 'k', value: 'v' };
    expect(workflowIssues(flow(node)).map((issue) => issue.message)).toEqual([
      'If: connect the "true" branch',
      'If: connect the "false" branch',
    ]);
  });

  it('asks for the key and the value of a condition', () => {
    const outputs = { true: 'm', false: 'm' };
    const node = { ...createConditionNode('c'), outputs };
    expect(codes(flow(node, model))).toEqual(['c/null/missing_key', 'c/null/missing_value']);
    const exists = { ...node, key: 'k', operator: 'exists' as const };
    expect(codes(flow(exists, model))).toEqual([]);
  });

  it('asks for the question of an AI check', () => {
    const outputs = { yes: 'm', no: 'm' };
    const node = { ...createClassifierNode('c'), route, questions: [], outputs };
    expect(codes(flow(node, model))).toEqual(['c/null/missing_question']);
  });

  it('asks a guardrail what to look for, its model and its answer', () => {
    const base = { ...createGuardNode('g'), detectors: [], outputs: { next: 'm' } };
    const ai = { route: null, kinds: [], timeoutMs: 1000, onError: 'block' as const };
    expect(workflowIssues(flow(base, model))).toEqual([
      {
        nodeId: 'g',
        port: null,
        code: 'missing_detector',
        message: 'Mask personal data: choose a guardrail, or what the patterns look for',
      },
    ]);
    expect(codes(flow({ ...base, terms: ['Jane'] }, model))).toEqual([]);
    expect(codes(flow({ ...base, ai: { ...ai, route, kinds: ['person'] } }, model))).toEqual([]);
    expect(codes(flow({ ...base, ai, action: 'block', message: '' }, model))).toEqual([
      'g/null/missing_detector',
      'g/null/missing_model',
      'g/null/missing_message',
    ]);
  });

  it('asks a Block step for its answer', () => {
    expect(codes(flow({ ...createBlockNode('b'), message: '' }))).toEqual([
      'b/null/missing_message',
    ]);
  });

  it('reports steps on the wrong side of the model', () => {
    const early = { ...createRestoreNode('r'), outputs: { next: 'm' } };
    expect(codes(flow(early, model))).toEqual(['r/null/misplaced']);
    const first = { ...model, outputs: { next: 'b' } };
    expect(workflowIssues(flow(first, createBlockNode('b')))).toEqual([
      {
        nodeId: 'b',
        port: null,
        code: 'misplaced',
        message: 'Block: this step works on the request, place it before the model',
      },
    ]);
  });

  it('reports an answer step that is also reached before the model', () => {
    const outputs = { true: 'm', false: 'r' };
    const split = { ...createConditionNode('c'), key: 'k', value: 'v', outputs };
    const first = { ...model, outputs: { next: 'r' } };
    expect(workflowIssues(flow(split, first, createRestoreNode('r')))).toEqual([
      {
        nodeId: 'r',
        port: null,
        code: 'misplaced',
        message: 'Restore data: this step works on the answer, place it after a model',
      },
    ]);
  });

  describe('a guardrail after the model', () => {
    const first = { ...model, outputs: { next: 'g' } };
    const block = { ...createGuardNode('g'), action: 'block' as const };

    it('is in its place, and nothing has to follow it', () => {
      expect(codes(flow(first, block))).toEqual([]);
      const then = { ...block, outputs: { next: 'r' } };
      expect(codes(flow(first, then, createRestoreNode('r')))).toEqual([]);
    });

    it.each(['mask', 'redact'] as const)('can only block, not %s', (action) => {
      expect(workflowIssues(flow(first, { ...block, action, label: '' }))).toEqual([
        {
          nodeId: 'g',
          port: null,
          code: 'unsupported_action',
          message: 'Guardrail: after the model, a guardrail can only block',
        },
      ]);
    });

    it('still needs what to look for and its answer', () => {
      expect(codes(flow(first, { ...block, detectors: [], message: '' }))).toEqual([
        'g/null/missing_detector',
        'g/null/missing_message',
      ]);
    });

    it('cannot be on both sides of the model', () => {
      const outputs = { true: 'm', false: 'g' };
      const split = { ...createConditionNode('c'), key: 'k', value: 'v', outputs };
      expect(workflowIssues(flow(split, first, block))).toEqual([
        {
          nodeId: 'g',
          port: null,
          code: 'misplaced',
          message:
            'Mask personal data: place this step before the model or after it, not on both paths',
        },
      ]);
      expect(codes(flow(split, first, { ...block, action: 'mask' }))).toEqual([
        'g/null/unsupported_action',
        'g/null/misplaced',
      ]);
    });
  });

  describe('a connected guardrail', () => {
    const ref = (provider: GuardrailProviderId): WorkflowGuardrailRef => ({
      id: 'conn-1',
      provider,
      timeoutMs: 8000,
      onError: 'block',
    });
    const connected = (provider: GuardrailProviderId, over: Partial<WorkflowGuardNode> = {}) => ({
      ...createGuardNode('g'),
      detectors: [],
      guardrail: ref(provider),
      outputs: { next: 'm' },
      ...over,
    });
    const verdictOnly = GUARDRAIL_PROVIDERS.filter((def) => def.returns === 'verdict');

    it('does not need the built-in detectors nor their model', () => {
      const ai = { route: null, kinds: [], timeoutMs: 1000, onError: 'block' as const };
      expect(codes(flow(connected('presidio', { ai }), model))).toEqual([]);
      expect(codes(flow(connected('presidio', { action: 'redact' }), model))).toEqual([]);
      expect(codes(flow(connected('presidio', { action: 'block' }), model))).toEqual([]);
    });

    it.each(verdictOnly.map((def) => def.id))('%s gives a verdict: it can only block', (id) => {
      expect(codes(flow(connected(id, { action: 'block' }), model))).toEqual([]);
      for (const action of ['mask', 'redact'] as const) {
        expect(workflowIssues(flow(connected(id, { action }), model))).toEqual([
          {
            nodeId: 'g',
            port: null,
            code: 'unsupported_action',
            message: 'Mask personal data: this guardrail gives a verdict, so it can only block',
          },
        ]);
      }
    });

    it('asks for the answer of a guardrail that blocks', () => {
      const node = connected('lakera_guard', { action: 'block', message: '' });
      expect(codes(flow(node, model))).toEqual(['g/null/missing_message']);
    });

    it('reports one action problem after the model, and the same placement rules', () => {
      const first = { ...model, outputs: { next: 'g' } };
      const after = (provider: GuardrailProviderId, action: WorkflowGuardNode['action']) =>
        workflowIssues(flow(first, connected(provider, { action, outputs: { next: null } })));
      expect(after('llama_guard', 'block')).toEqual([]);
      expect(after('presidio', 'block')).toEqual([]);
      expect(after('llama_guard', 'mask').map((issue) => issue.message)).toEqual([
        'Mask personal data: this guardrail gives a verdict, so it can only block',
      ]);
      expect(after('presidio', 'mask').map((issue) => issue.message)).toEqual([
        'Mask personal data: after the model, a guardrail can only block',
      ]);
    });
  });
});
