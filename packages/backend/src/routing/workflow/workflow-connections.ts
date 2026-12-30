import { BadRequestException } from '@nestjs/common';
import {
  isDecisionProvider,
  type GuardrailConnection,
  type WorkflowDefinition,
  type WorkflowIssue,
  type WorkflowNode,
} from 'manifest-shared';

/** True when a step calls a service of the account: a guardrail or a decision model. */
export function workflowUsesConnections(definition: WorkflowDefinition): boolean {
  return definition.nodes.some(
    (node) =>
      (node.type === 'guard' && node.guardrail !== null) ||
      (node.type === 'decision' && node.decision !== null),
  );
}

const GUARDRAIL_GONE = 'this guardrail is no longer connected. Choose another one.';
const DECISION_GONE = 'this decision model is no longer connected. Choose another one.';

/** What is wrong with the connection a step names, or null. */
function connectionProblem(node: WorkflowNode, connections: GuardrailConnection[]): string | null {
  if (node.type === 'guard' && node.guardrail) {
    const found = connections.find((entry) => entry.id === node.guardrail?.id);
    return !found || isDecisionProvider(found.provider) ? GUARDRAIL_GONE : null;
  }
  if (node.type === 'decision' && node.decision) {
    const found = connections.find((entry) => entry.id === node.decision?.id);
    return !found || !isDecisionProvider(found.provider) ? DECISION_GONE : null;
  }
  return null;
}

function withConnection(node: WorkflowNode, connections: GuardrailConnection[]): WorkflowNode {
  const problem = connectionProblem(node, connections);
  if (problem) {
    const fallback = node.type === 'guard' ? 'Guardrail' : 'Decision';
    throw new BadRequestException(`${node.label || fallback}: ${problem}`);
  }
  const provider = (id: string) => connections.find((entry) => entry.id === id)!.provider;
  if (node.type === 'guard' && node.guardrail) {
    return { ...node, guardrail: { ...node.guardrail, provider: provider(node.guardrail.id) } };
  }
  if (node.type === 'decision' && node.decision) {
    return { ...node, decision: { ...node.decision, provider: provider(node.decision.id) } };
  }
  return node;
}

/**
 * The steps of a saved workflow whose guardrail or decision model is gone, as
 * issues. The proxy stops every request that reaches such a step, so whoever
 * reads the workflow must be told.
 */
export function connectionIssues(
  definition: WorkflowDefinition,
  connections: GuardrailConnection[],
): WorkflowIssue[] {
  return definition.nodes.flatMap((node): WorkflowIssue[] => {
    const problem = connectionProblem(node, connections);
    if (!problem) return [];
    const code = node.type === 'guard' ? 'missing_guardrail' : 'missing_decision';
    const fallback = node.type === 'guard' ? 'Guardrail' : 'Decision';
    return [
      { nodeId: node.id, port: null, code, message: `${node.label || fallback}: ${problem}` },
    ];
  });
}

/**
 * Checks that every guardrail and decision model a step names is still
 * connected to the account, and stamps the provider the connection really has.
 */
export function withConnections(
  definition: WorkflowDefinition,
  connections: GuardrailConnection[],
): WorkflowDefinition {
  return {
    ...definition,
    nodes: definition.nodes.map((node) => withConnection(node, connections)),
  };
}
