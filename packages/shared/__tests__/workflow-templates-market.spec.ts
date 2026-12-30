import { DECISION_PROVIDER_IDS } from '../src/guardrail-types';
import { GUARDRAIL_PROVIDERS, guardrailProvidersIn } from '../src/guardrails';
import {
  findWorkflowNode,
  workflowPassthroughPort,
  workflowPhaseOf,
  workflowReach,
  type WorkflowDefinition,
  type WorkflowGuardrailRef,
} from '../src/workflow';
import type { WorkflowDecisionRef } from '../src/workflow-decision';
import { workflowIssues } from '../src/workflow-issues';
import {
  createDecisionWorkflow,
  createInjectionWorkflow,
  createPolicyWorkflow,
} from '../src/workflow-templates-market';

const guardrails = GUARDRAIL_PROVIDERS.filter((def) => def.returns !== 'decision');
/** The template once the account picked a guardrail for each of its Guardrail steps. */
const withGuardrail = (
  definition: WorkflowDefinition,
  provider: WorkflowGuardrailRef['provider'],
): WorkflowDefinition => ({
  ...definition,
  nodes: definition.nodes.map((node) =>
    node.type === 'guard'
      ? { ...node, guardrail: { id: 'conn-1', provider, timeoutMs: 8000, onError: 'block' } }
      : node,
  ),
});
const guards = (definition: WorkflowDefinition) =>
  definition.nodes.flatMap((node) => (node.type === 'guard' ? [node] : []));

describe('createPolicyWorkflow', () => {
  const definition = createPolicyWorkflow();

  it('checks the request before the model and the answer after it', () => {
    const reach = workflowReach(definition);
    expect(workflowPhaseOf(reach, 'policy')).toBe('request');
    expect(workflowPhaseOf(reach, 'answer-policy')).toBe('response');
    expect(findWorkflowNode(definition, 'policy')?.outputs).toEqual({ next: 'model' });
    expect(findWorkflowNode(definition, 'model')?.outputs).toEqual({ next: 'answer-policy' });
    expect(findWorkflowNode(definition, 'answer-policy')?.outputs).toEqual({ next: null });
  });

  it('blocks on both sides, with an answer for each, and waits for a guardrail', () => {
    const [request, answer] = guards(definition);
    for (const guard of [request, answer]) {
      expect(guard.guardrail).toBeNull();
      expect(guard.action).toBe('block');
      expect(guard.message).not.toBe('');
    }
    expect(request.label).toBe('Denied topics');
    expect(answer.label).toBe('Check the answer');
    expect(request.message).not.toBe(answer.message);
    expect(workflowIssues(definition).map((issue) => [issue.nodeId, issue.code])).toEqual([
      ['policy', 'missing_guardrail'],
      ['answer-policy', 'missing_guardrail'],
    ]);
  });

  it.each(guardrails.map((def) => def.id))('is complete once %s does the checks', (provider) => {
    expect(workflowIssues(withGuardrail(definition, provider))).toEqual([]);
  });

  it('has a service to offer for its checks', () => {
    expect(guardrailProvidersIn('content_policy').length).toBeGreaterThan(0);
  });
});

describe('createInjectionWorkflow', () => {
  const definition = createInjectionWorkflow();

  it('stops the request before the model, which answers the rest', () => {
    const [guard, ...others] = guards(definition);
    expect(others).toEqual([]);
    expect(guard).toMatchObject({
      id: 'injection',
      label: 'Prompt injection',
      guardrail: null,
      action: 'block',
      outputs: { next: 'model' },
    });
    expect(guard.message).toContain('override the instructions');
    expect(workflowPhaseOf(workflowReach(definition), 'injection')).toBe('request');
    expect(findWorkflowNode(definition, 'model')).toMatchObject({ source: 'routing' });
  });

  it.each(guardrailProvidersIn('prompt_injection').map((def) => def.id))(
    'is complete once %s does the check',
    (provider) => {
      expect(workflowIssues(withGuardrail(definition, provider))).toEqual([]);
    },
  );
});

describe('createDecisionWorkflow', () => {
  const definition = createDecisionWorkflow();
  const risk = findWorkflowNode(definition, 'risk');
  const ref: WorkflowDecisionRef = {
    id: 'conn-1',
    provider: 'typesafe_jev',
    model: null,
    timeoutMs: 5000,
  };

  it('asks a yes/no question about the request, and gives each verdict its path', () => {
    expect(risk).toMatchObject({
      type: 'decision',
      place: 'request',
      kind: 'predicate',
      decision: null,
      label: 'Risky request?',
      outputs: { yes: 'blocked', unsure: 'review', no: 'model' },
    });
    expect(risk).toMatchObject({ instructions: expect.stringMatching(/\?$/) });
    expect(findWorkflowNode(definition, 'model')?.type).toBe('inference');
  });

  it('refuses a clear yes and a doubt with two different answers', () => {
    const blocked = findWorkflowNode(definition, 'blocked');
    const review = findWorkflowNode(definition, 'review');
    expect(blocked).toMatchObject({ type: 'block', label: 'Refuse' });
    expect(review).toMatchObject({ type: 'block', label: 'Review' });
    expect(review).toMatchObject({ message: expect.stringContaining('review by a person') });
    expect(blocked).not.toMatchObject({ message: (review as { message: string }).message });
  });

  it('carries on to the model when the decision has nothing to report', () => {
    if (!risk) throw new Error('the template has no decision step');
    expect(risk.outputs[workflowPassthroughPort(risk) ?? '']).toBe('model');
  });

  it.each(DECISION_PROVIDER_IDS)('is complete once %s answers', (provider) => {
    const nodes = definition.nodes.map((node) =>
      node.type === 'decision' ? { ...node, decision: { ...ref, provider } } : node,
    );
    expect(workflowIssues({ ...definition, nodes })).toEqual([]);
  });
});

describe('market templates', () => {
  it.each([
    ['policy', createPolicyWorkflow],
    ['injection', createInjectionWorkflow],
    ['decision', createDecisionWorkflow],
  ] as const)('builds a fresh %s workflow each time', (_name, create) => {
    const first = create();
    first.nodes[1].label = 'changed';
    first.nodes.pop();
    expect(create()).not.toEqual(first);
    expect(create()).toEqual(create());
  });
});
