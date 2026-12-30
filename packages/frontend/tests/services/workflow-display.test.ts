import { describe, expect, it } from 'vitest';
import {
  createBlockNode,
  createConditionNode,
  createConditionRule,
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  createInferenceNode,
  createRestoreNode,
  type GuardrailProviderId,
  type WorkflowConditionRule,
  type WorkflowGuardNode,
} from 'manifest-shared';
import {
  ANSWER_GUARD_HINT,
  ANSWER_IN_ONE_PIECE,
  NODE_KIND_HINTS,
  NODE_KIND_LABELS,
  CONNECTION_GONE,
  branchActionLabel,
  conditionSummary,
  guardSummary,
  modelStepNote,
  modelStepSummary,
  modelStepTitle,
  nodeKindHint,
  nodeLabel,
  nodeSummary,
  stepTitle,
} from '../../src/services/workflow-display';
import { EMPTY_CATALOG } from '../../src/services/workflow-route-view';
import {
  catalogOf,
  customRoute,
  defaultRoute,
  modelRoute,
  twoRoutes,
} from './workflow-route.fixtures';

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
  const rule = (over: Partial<WorkflowConditionRule>): WorkflowConditionRule => ({
    ...createConditionRule('b1'),
    ...over,
  });
  const condition = (...rules: WorkflowConditionRule[]) =>
    conditionSummary({ ...createConditionNode('c'), rules });

  it('reads like the test of its only branch', () => {
    expect(conditionSummary(createConditionNode('c'))).toBe('New branch');
    expect(condition(rule({ key: 'x-plan', value: 'pro' }))).toBe('x-plan = pro');
    expect(condition(rule({ source: 'tag', key: 'team', operator: 'exists' }))).toBe(
      'tag team is set',
    );
  });

  it('counts the branches once there are several, and says when there is none', () => {
    expect(condition(rule({ key: 'a' }), rule({ key: 'b' }), rule({ key: 'c' }))).toBe(
      '3 branches, the first match wins',
    );
    expect(condition()).toBe('No branch yet');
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

describe('a Model step', () => {
  const catalog = twoRoutes();
  const onDefault = createInferenceNode('m');
  const onTier = createInferenceNode('m', 'tier-1');
  const onGone = { ...createInferenceNode('m', 'tier-9'), label: 'Old model' };
  const unset = { ...createInferenceNode('m'), source: 'tier' as const, label: '' };

  it('goes by the name of its route', () => {
    expect(modelStepTitle(onDefault, catalog)).toBe('Default');
    expect(modelStepTitle(onTier, catalog)).toBe('Premium');
    expect(modelStepTitle(onGone, catalog)).toBe('Old model');
    expect(modelStepTitle(unset, catalog)).toBe('Model');
    expect(stepTitle(onTier, catalog)).toBe('Premium');
    expect(stepTitle(createBlockNode('b'), catalog)).toBe('Block');
  });

  it('names the model that answers, or says why there is none', () => {
    expect(modelStepSummary(onDefault, catalog)).toBe('GPT X');
    expect(modelStepSummary(onTier, catalog)).toBe('No model yet');
    expect(modelStepSummary(onGone, catalog)).toBe('This route no longer exists');
    expect(modelStepSummary(unset, catalog)).toBe('Choose a route');
  });

  it('says how many fallbacks the route has, and how the answer leaves', () => {
    expect(modelStepNote(onDefault, catalog, false)).toBe('No fallback');
    expect(modelStepNote(onDefault, catalog, true)).toBe(`No fallback · ${ANSWER_IN_ONE_PIECE}`);
    const backed = catalogOf([defaultRoute({ fallbacks: [modelRoute('a'), modelRoute('b')] })]);
    expect(modelStepNote(onDefault, backed, false)).toBe('+2 fallbacks');
    expect(modelStepNote(onDefault, backed, true)).toBe(
      '+2 fallbacks · sent in one piece once checked',
    );
  });

  it('says what happens while a route has no model, and nothing for a route that is gone', () => {
    const empty = catalogOf([defaultRoute({ primary: null }), customRoute('tier-1')]);
    expect(modelStepNote(onDefault, empty, false)).toBe('Requests that name a model still work');
    expect(modelStepNote(onTier, empty, true)).toBe('Uses the default route until then');
    expect(modelStepNote(onGone, empty, false)).toBe('');
  });
});

describe('nodeSummary', () => {
  it('sums up every type of step', () => {
    const catalog = twoRoutes();
    expect(nodeSummary(createDefaultWorkflow().nodes[0]!, catalog)).toBe('Every request');
    expect(nodeSummary(createConditionNode('c'), catalog)).toBe('New branch');
    expect(nodeSummary(connected('presidio', 'mask'), catalog)).toContain('Presidio');
    expect(nodeSummary(createDecisionNode('d'), catalog)).toBe('Choose a decision model');
    expect(nodeSummary(createRestoreNode('r'), catalog)).toBe('Masked values go back in');
    expect(nodeSummary(createBlockNode('b'), catalog)).toBe('Answer with a message');
    expect(nodeSummary(createInferenceNode('m'), catalog)).toBe('GPT X');
  });
});

describe('names', () => {
  it('names a step after its label, else after its kind', () => {
    expect(nodeLabel(createBlockNode('b'))).toBe(createBlockNode('b').label);
    expect(nodeLabel({ ...createBlockNode('b'), label: '' })).toBe('Block');
    expect(NODE_KIND_LABELS.restore).toBe('Restore data');
  });

  it('says a step lost its connection before anything else', () => {
    expect(nodeSummary(connected('presidio', 'mask'), EMPTY_CATALOG, true)).toBe(CONNECTION_GONE);
    expect(CONNECTION_GONE).toBe('No longer connected');
  });

  it('says in full what the "+" of a branch does', () => {
    const condition = {
      ...createConditionNode('c'),
      label: 'Private?',
      rules: [{ ...createConditionRule('b1', 'Marked private'), key: 'x-private' }],
    };
    const model = { ...createInferenceNode('m'), label: 'Model' };
    const flow = { ...createDefaultWorkflow(), nodes: [condition, model] };
    const yes = { nodeId: 'c', port: 'b1' };
    expect(branchActionLabel(flow, yes)).toBe(
      'Add a step on the "Marked private" branch of Private?',
    );
    expect(branchActionLabel(flow, yes, false)).toBe(
      'Change the "Marked private" branch of Private?',
    );
    expect(branchActionLabel(flow, { nodeId: 'c', port: 'else' })).toBe(
      'Add a step on the "Otherwise" branch of Private?',
    );
    const next = { nodeId: 'm', port: 'next' };
    expect(branchActionLabel(flow, next)).toBe('Add a step after Model');
    expect(branchActionLabel(flow, next, false)).toBe('Change what follows Model');
    expect(branchActionLabel(flow, { nodeId: 'gone', port: 'next' })).toBe('Add a step here');
  });
});
