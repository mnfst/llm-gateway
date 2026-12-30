import { describe, expect, it } from 'vitest';
import {
  createBlockNode,
  createConditionNode,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  type GuardrailProviderId,
  type ModelRoute,
  type WorkflowConditionNode,
  type WorkflowGuardNode,
} from 'manifest-shared';
import {
  ANSWER_GUARD_HINT,
  NODE_KIND_HINTS,
  NODE_KIND_LABELS,
  CONNECTION_GONE,
  branchActionLabel,
  conditionSummary,
  guardSummary,
  nodeKindHint,
  nodeLabel,
  nodeSummary,
  routeModelLabel,
} from '../../src/services/workflow-display';
import type { AvailableModel } from '../../src/services/api';

const route = (model: string, provider = 'openai'): ModelRoute => ({
  provider,
  authType: 'api_key',
  model,
});
const model = (model_name: string, provider: string, display_name?: string) =>
  ({ model_name, provider, display_name }) as AvailableModel;
const guard = (over: Partial<WorkflowGuardNode> = {}): WorkflowGuardNode => ({
  ...createGuardNode('g'),
  ...over,
});
const connected = (provider: GuardrailProviderId, action: WorkflowGuardNode['action']) =>
  guard({ action, guardrail: { id: 'c', provider, timeoutMs: 8000, onError: 'block' } });

describe('labels and hints', () => {
  it('names a guard step a guardrail and says what one does on the answer', () => {
    expect(NODE_KIND_LABELS.guard).toBe('Guardrail');
    expect(NODE_KIND_HINTS.guard).toContain('Check the request');
    expect(ANSWER_GUARD_HINT).toContain('Check the answer');
    expect(ANSWER_GUARD_HINT).toContain('hold it back');
  });

  it('names a decision step and says what one does on each side of the model', () => {
    expect(NODE_KIND_LABELS.decision).toBe('Decision');
    expect(nodeKindHint('decision', false)).toBe(NODE_KIND_HINTS.decision);
    expect(nodeKindHint('decision', false)).toContain('branch on its answer');
    expect(nodeKindHint('decision', true)).toContain('hold it for review');
    expect(nodeKindHint('guard', true)).toBe(ANSWER_GUARD_HINT);
    expect(nodeKindHint('guard', false)).toBe(NODE_KIND_HINTS.guard);
    expect(nodeKindHint('restore', true)).toBe(NODE_KIND_HINTS.restore);
  });
});

describe('conditionSummary', () => {
  const condition = (over: Partial<WorkflowConditionNode>) =>
    conditionSummary({ ...createConditionNode('c'), ...over });

  it('reads like the test it runs', () => {
    expect(condition({})).toBe('Not set up yet');
    expect(condition({ key: 'private', value: 'true' })).toBe('private = true');
    expect(condition({ key: 'private' })).toBe('private = …');
    expect(condition({ key: 'plan', operator: 'contains', value: 'pro' })).toBe(
      'plan contains pro',
    );
    expect(condition({ source: 'header', key: 'x-team', operator: 'exists', value: 'old' })).toBe(
      'header x-team is set',
    );
  });
});

describe('guardSummary', () => {
  it.each(['mask', 'redact', 'block'] as const)(
    'asks for a guardrail while a step set to %s has none',
    (action) => {
      expect(guardSummary(guard({ action }))).toBe('Choose a guardrail');
    },
  );

  it('reads nothing of what an older draft looked for by itself', () => {
    const older = {
      ...guard(),
      detectors: ['email', 'phone'],
      terms: ['Jane'],
      ai: { kinds: ['person'] },
    };
    expect(guardSummary(older as WorkflowGuardNode)).toBe('Choose a guardrail');
  });

  it.each<[GuardrailProviderId, WorkflowGuardNode['action'], string]>([
    ['presidio', 'mask', 'Presidio · masks what it finds'],
    ['presidio', 'redact', 'Presidio · redacts what it finds'],
    ['presidio', 'block', 'Presidio · blocks what it finds'],
    ['llama_guard', 'block', 'Llama Guard · blocks what it flags'],
  ])('names a connected %s that is set to %s', (provider, action, text) => {
    expect(guardSummary(connected(provider, action))).toBe(text);
  });
});

describe('routeModelLabel and nodeSummary', () => {
  const models = [
    model('gpt-x', 'openrouter', 'GPT X (router)'),
    model('gpt-x', 'OpenAI', 'GPT X'),
    model('bare', 'openai'),
  ];

  it('prefers the same provider, then the same model, then the id', () => {
    expect(routeModelLabel(route('gpt-x'), models)).toBe('GPT X');
    expect(routeModelLabel(route('gpt-x', 'azure'), models)).toBe('GPT X (router)');
    expect(routeModelLabel(route('bare'), models)).toBe('bare');
    expect(routeModelLabel(route('custom:1234/qwen'), models)).toBe('qwen');
    expect(routeModelLabel(null, models)).toBe('Choose a model');
  });

  it('sums up every type of step', () => {
    expect(nodeSummary(createDefaultWorkflow().nodes[0]!, models)).toBe('Every request');
    expect(nodeSummary(createConditionNode('c'), models)).toBe('Not set up yet');
    expect(nodeSummary(connected('presidio', 'mask'), models)).toContain('Presidio');
    expect(nodeSummary(createDecisionNode('d'), models)).toBe('Choose a decision model');
    expect(nodeSummary(createRestoreNode('r'), models)).toBe('Masked values go back in');
    expect(nodeSummary(createBlockNode('b'), models)).toBe('Answer with a message');
    expect(nodeSummary(createInferenceNode('m', null), models)).toBe("This key's routing");
    expect(nodeSummary(createInferenceNode('m', route('gpt-x')), models)).toBe('GPT X');
    const unset = { ...createInferenceNode('m', null), source: 'model' as const };
    expect(nodeSummary(unset, models)).toBe('Choose a model');
  });
});

describe('names', () => {
  it('names a step after its label, else after its kind', () => {
    expect(nodeLabel(createBlockNode('b'))).toBe(createBlockNode('b').label);
    expect(nodeLabel({ ...createBlockNode('b'), label: '' })).toBe('Block');
    expect(NODE_KIND_LABELS.restore).toBe('Restore data');
  });

  it('says a step lost its connection before anything else', () => {
    expect(nodeSummary(connected('presidio', 'mask'), [], true)).toBe(CONNECTION_GONE);
    expect(CONNECTION_GONE).toBe('No longer connected');
  });

  it('says in full what the "+" of a branch does', () => {
    const condition = { ...createConditionNode('c'), label: 'Private?' };
    const model = { ...createInferenceNode('m', null), label: 'Model' };
    const flow = { ...createDefaultWorkflow(), nodes: [condition, model] };
    const yes = { nodeId: 'c', port: 'true' };
    expect(branchActionLabel(flow, yes)).toBe('Add a step on the "true" branch of Private?');
    expect(branchActionLabel(flow, yes, false)).toBe('Change the "true" branch of Private?');
    const next = { nodeId: 'm', port: 'next' };
    expect(branchActionLabel(flow, next)).toBe('Add a step after Model');
    expect(branchActionLabel(flow, next, false)).toBe('Change what follows Model');
    expect(branchActionLabel(flow, { nodeId: 'gone', port: 'next' })).toBe('Add a step here');
  });
});
