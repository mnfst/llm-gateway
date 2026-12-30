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
  conditionSummary,
  formatMs,
  formatRunTime,
  guardSummary,
  nodeKindHint,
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
  it('lists what the built-in patterns look for, three names at most', () => {
    expect(guardSummary(guard())).toBe('Mask emails, phones, cards +1');
    expect(guardSummary(guard({ detectors: ['secret'], action: 'block' }))).toBe(
      'Block on secrets',
    );
    const ai = { route: null, timeoutMs: 1, onError: 'block' as const };
    expect(
      guardSummary(
        guard({
          detectors: ['ssn'],
          terms: ['Jane', 'Bluebird'],
          ai: { ...ai, kinds: ['person'] },
          action: 'redact',
        }),
      ),
    ).toBe('Remove SSNs, 2 listed, names (AI)');
    expect(guardSummary(guard({ detectors: [], ai: { ...ai, kinds: [] } }))).toBe(
      'Nothing to look for yet',
    );
  });

  it.each<[GuardrailProviderId, WorkflowGuardNode['action'], string]>([
    ['presidio', 'mask', 'Presidio · masks what it finds'],
    ['presidio', 'redact', 'Presidio · removes what it finds'],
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

describe('formatMs and formatRunTime', () => {
  it('switches to seconds from one second on', () => {
    expect(formatMs(0)).toBe('0 ms');
    expect(formatMs(41.6)).toBe('42 ms');
    expect(formatMs(999)).toBe('999 ms');
    expect(formatMs(1000)).toBe('1.0 s');
    expect(formatMs(12_340)).toBe('12.3 s');
  });

  it('shows the time for today, and the day before it otherwise', () => {
    const now = new Date(2026, 11, 28, 21, 0, 0);
    expect(formatRunTime(new Date(2026, 11, 28, 9, 5, 7).toISOString(), now)).toBe('09:05:07');
    expect(formatRunTime(new Date(2026, 11, 27, 0, 5, 7).toISOString(), now)).toBe('Dec 27, 00:05');
    expect(formatRunTime('not a date', now)).toBe('');
    expect(formatRunTime(new Date().toISOString())).toMatch(/^\d\d:\d\d:\d\d$/);
  });
});
