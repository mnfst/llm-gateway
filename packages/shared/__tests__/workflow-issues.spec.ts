import { GUARDRAIL_PROVIDERS, type GuardrailProviderId } from '../src/guardrails';
import type {
  WorkflowConditionNode,
  WorkflowDefinition,
  WorkflowGuardNode,
  WorkflowGuardrailRef,
  WorkflowNode,
} from '../src/workflow';
import { workflowIssues } from '../src/workflow-issues';
import { createWorkflowFromTemplate } from '../src/workflow-template-list';
import {
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createGuardNode,
  createInferenceNode,
  createPrivacyWorkflow,
  createRestoreNode,
} from '../src/workflow-templates';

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
const model = createInferenceNode('m');
/** A complete If step: its branch leads to `then`, otherwise to `otherwise`. */
const split = (then: string | null, otherwise: string | null): WorkflowConditionNode => ({
  ...createConditionNode('c'),
  rules: [{ ...createConditionRule('b1'), key: 'x-team', value: 'a' }],
  outputs: { b1: then, else: otherwise },
});
const ref = (provider: GuardrailProviderId): WorkflowGuardrailRef => ({
  id: 'conn-1',
  provider,
  timeoutMs: 8000,
  onError: 'block',
});

describe('workflowIssues', () => {
  it('asks the masking template for its guardrail only', () => {
    const template = createWorkflowFromTemplate('masking');
    expect(codes(template)).toEqual(['mask/null/missing_guardrail']);
    const nodes = template.nodes.map((node) =>
      node.type === 'guard' ? { ...node, guardrail: ref('presidio') } : node,
    );
    expect(workflowIssues({ ...template, nodes })).toEqual([]);
  });

  it('asks the privacy template for its decision model and its private route only', () => {
    expect(codes(createWorkflowFromTemplate('privacy'))).toEqual([
      'privacy-check/null/missing_decision',
      'private/null/missing_model',
    ]);
    expect(codes(createPrivacyWorkflow('tier-1'))).toEqual(['privacy-check/null/missing_decision']);
    const template = createPrivacyWorkflow('tier-1');
    const decision = {
      id: 'conn-1',
      provider: 'vercel_ai_gateway' as const,
      model: null,
      timeoutMs: 1000,
    };
    const nodes = template.nodes.map((node) =>
      node.type === 'decision' ? { ...node, decision } : node,
    );
    expect(codes({ ...template, nodes })).toEqual([]);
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
    expect(workflowIssues(flow(split(null, null))).map((issue) => issue.message)).toEqual([
      'If: connect the "b1" branch',
      'If: connect the "otherwise" branch',
    ]);
  });

  it('asks a model step that uses a custom tier for the tier', () => {
    const waiting = { ...createInferenceNode('m'), source: 'tier' as const };
    expect(workflowIssues(flow(waiting))).toEqual([
      { nodeId: 'm', port: null, code: 'missing_model', message: 'Model: choose its route' },
    ]);
    expect(workflowIssues(flow({ ...waiting, tier: '', label: 'Fast' }))).toEqual([
      { nodeId: 'm', port: null, code: 'missing_model', message: 'Fast: choose its route' },
    ]);
    expect(codes(flow(createInferenceNode('m', 'tier-1')))).toEqual([]);
  });

  it('asks nothing of a model step on the default route, whatever is left in its tier', () => {
    expect(codes(flow(model))).toEqual([]);
    expect(codes(flow({ ...model, tier: 'tier-1' }))).toEqual([]);
  });

  it('asks a Guardrail step for the guardrail that checks, and for its answer', () => {
    const base = { ...createGuardNode('g'), outputs: { next: 'm' } };
    expect(workflowIssues(flow(base, model))).toEqual([
      {
        nodeId: 'g',
        port: null,
        code: 'missing_guardrail',
        message: 'Mask personal data: choose the guardrail that checks',
      },
    ]);
    for (const action of ['mask', 'redact'] as const) {
      expect(codes(flow({ ...base, action }, model))).toEqual(['g/null/missing_guardrail']);
    }
    expect(codes(flow({ ...base, action: 'block', message: '' }, model))).toEqual([
      'g/null/missing_guardrail',
      'g/null/missing_message',
    ]);
  });

  it('has nothing the gateway could check with by itself: an older draft waits for a guardrail', () => {
    const draft = { ...createGuardNode('g'), outputs: { next: 'm' }, detectors: ['email'] };
    const older = { ...draft, terms: ['Jane'], ai: { model: 'm', kinds: ['person'] } };
    expect(codes(flow(older as WorkflowGuardNode, model))).toEqual(['g/null/missing_guardrail']);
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
    const first = { ...model, outputs: { next: 'r' } };
    expect(workflowIssues(flow(split('m', 'r'), first, createRestoreNode('r')))).toEqual([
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
    const block = {
      ...createGuardNode('g'),
      guardrail: ref('presidio'),
      action: 'block' as const,
    };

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

    it('still needs its guardrail and its answer', () => {
      expect(codes(flow(first, { ...block, guardrail: null, message: '' }))).toEqual([
        'g/null/missing_guardrail',
        'g/null/missing_message',
      ]);
      expect(codes(flow(first, { ...block, guardrail: null, action: 'mask' }))).toEqual([
        'g/null/missing_guardrail',
        'g/null/unsupported_action',
      ]);
    });

    it('cannot be on both sides of the model', () => {
      const both = split('m', 'g');
      expect(workflowIssues(flow(both, first, block))).toEqual([
        {
          nodeId: 'g',
          port: null,
          code: 'misplaced',
          message:
            'Mask personal data: place this step before the model or after it, not on both paths',
        },
      ]);
      expect(codes(flow(both, first, { ...block, action: 'mask' }))).toEqual([
        'g/null/unsupported_action',
        'g/null/misplaced',
      ]);
    });
  });

  describe('a connected guardrail', () => {
    const connected = (provider: GuardrailProviderId, over: Partial<WorkflowGuardNode> = {}) => ({
      ...createGuardNode('g'),
      guardrail: ref(provider),
      outputs: { next: 'm' },
      ...over,
    });
    const verdictOnly = GUARDRAIL_PROVIDERS.filter((def) => def.returns === 'verdict');

    it('needs nothing else when its guardrail returns what it found, whatever the action', () => {
      expect(codes(flow(connected('presidio'), model))).toEqual([]);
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
