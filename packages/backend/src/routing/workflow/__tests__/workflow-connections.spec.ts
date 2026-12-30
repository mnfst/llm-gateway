import { BadRequestException } from '@nestjs/common';
import {
  createDecisionNode,
  createDefaultWorkflow,
  createGuardNode,
  type GuardrailConnection,
  type WorkflowDefinition,
  type WorkflowNode,
} from 'manifest-shared';
import {
  connectionIssues,
  withConnections,
  workflowUsesConnections,
} from '../workflow-connections';

const guardRef = {
  id: 'g-1',
  provider: 'llama_guard' as const,
  timeoutMs: 5000,
  onError: 'block' as const,
};
const decisionRef = {
  id: 'd-1',
  provider: 'openai_decisions' as const,
  model: null,
  timeoutMs: 5000,
};
const connections = [
  { id: 'g-1', provider: 'presidio' },
  { id: 'd-1', provider: 'vercel_ai_gateway' },
] as GuardrailConnection[];
const flow = (...nodes: WorkflowNode[]): WorkflowDefinition => {
  const base = createDefaultWorkflow();
  return { ...base, nodes: [...base.nodes, ...nodes] };
};
const guard = (guardrail: typeof guardRef | null, label = 'Check') => ({
  ...createGuardNode('g'),
  label,
  guardrail,
});
const decision = (ref: typeof decisionRef | null, label = 'Risky?') => ({
  ...createDecisionNode('d'),
  label,
  decision: ref,
});

describe('workflowUsesConnections', () => {
  it('is true when a step names a guardrail or a decision model', () => {
    expect(workflowUsesConnections(flow(guard(null), decision(null)))).toBe(false);
    expect(workflowUsesConnections(flow(guard(guardRef)))).toBe(true);
    expect(workflowUsesConnections(flow(decision(decisionRef)))).toBe(true);
  });
});

describe('withConnections', () => {
  it('stamps the provider each connection really has, and leaves the other steps alone', () => {
    const definition = flow(guard(guardRef), decision(decisionRef), guard(null));
    const { nodes } = withConnections(definition, connections);
    expect(nodes.find((node) => node.id === 'g')).toMatchObject({
      guardrail: { ...guardRef, provider: 'presidio' },
    });
    expect(nodes.find((node) => node.id === 'd')).toMatchObject({
      decision: { ...decisionRef, provider: 'vercel_ai_gateway' },
    });
    expect(nodes[0]).toBe(definition.nodes[0]);
  });

  it.each([
    [
      'a guardrail that is gone',
      flow(guard({ ...guardRef, id: 'nope' })),
      'Check: this guardrail is no longer connected',
    ],
    [
      'a decision model used as a guardrail',
      flow(guard({ ...guardRef, id: 'd-1' }, '')),
      'Guardrail: this guardrail is no longer connected',
    ],
    [
      'a decision model that is gone',
      flow(decision({ ...decisionRef, id: 'nope' })),
      'Risky?: this decision model is no longer connected',
    ],
    [
      'a guardrail used as a decision model',
      flow(decision({ ...decisionRef, id: 'g-1' }, '')),
      'Decision: this decision model is no longer connected',
    ],
  ])('refuses %s', (_, definition, message) => {
    const run = () => withConnections(definition, connections);
    expect(run).toThrow(BadRequestException);
    expect(run).toThrow(message);
  });
});

describe('connectionIssues', () => {
  it('finds nothing wrong with steps whose connections are there, or that name none', () => {
    const definition = flow(guard(guardRef), decision(decisionRef), guard(null));
    expect(connectionIssues(definition, connections)).toEqual([]);
  });

  // Good test: the proxy stops every request at such a step, so the owner must be told why.
  it('names each step whose guardrail or decision model is gone', () => {
    const definition = flow(guard(guardRef, ''), decision(decisionRef));
    expect(connectionIssues(definition, [])).toEqual([
      {
        nodeId: 'g',
        port: null,
        code: 'missing_guardrail',
        message: 'Guardrail: this guardrail is no longer connected. Choose another one.',
      },
      {
        nodeId: 'd',
        port: null,
        code: 'missing_decision',
        message: 'Risky?: this decision model is no longer connected. Choose another one.',
      },
    ]);
  });

  it('counts a connection of the other kind as gone', () => {
    const swapped = [
      { id: 'g-1', provider: 'vercel_ai_gateway' },
      { id: 'd-1', provider: 'presidio' },
    ] as GuardrailConnection[];
    const definition = flow(guard(guardRef), decision(decisionRef, ''));
    expect(connectionIssues(definition, swapped).map((issue) => issue.message)).toEqual([
      'Check: this guardrail is no longer connected. Choose another one.',
      'Decision: this decision model is no longer connected. Choose another one.',
    ]);
  });
});
