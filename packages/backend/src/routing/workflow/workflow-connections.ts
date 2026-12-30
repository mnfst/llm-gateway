import { BadRequestException } from '@nestjs/common';
import {
  isDecisionProvider,
  type GuardrailConnection,
  type WorkflowDefinition,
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

function refused(node: WorkflowNode, fallback: string, problem: string): BadRequestException {
  return new BadRequestException(`${node.label || fallback}: ${problem}`);
}

function withConnection(node: WorkflowNode, connections: GuardrailConnection[]): WorkflowNode {
  if (node.type === 'guard' && node.guardrail) {
    const found = connections.find((entry) => entry.id === node.guardrail?.id);
    if (!found || isDecisionProvider(found.provider)) {
      throw refused(
        node,
        'Guardrail',
        'this guardrail is no longer connected. Choose another one.',
      );
    }
    return { ...node, guardrail: { ...node.guardrail, provider: found.provider } };
  }
  if (node.type === 'decision' && node.decision) {
    const found = connections.find((entry) => entry.id === node.decision?.id);
    if (!found || !isDecisionProvider(found.provider)) {
      throw refused(
        node,
        'Decision',
        'this decision model is no longer connected. Choose another one.',
      );
    }
    return { ...node, decision: { ...node.decision, provider: found.provider } };
  }
  return node;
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
