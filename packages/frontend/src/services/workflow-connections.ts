import type {
  GuardrailConnection,
  WorkflowDefinition,
  WorkflowIssue,
  WorkflowNode,
} from 'manifest-shared';
import { NODE_KIND_LABELS } from './workflow-display.js';

/**
 * The guardrails and decision models the account connected, as the workflow
 * page reads them: undefined while the list loads, null when it could not be
 * read. A step is only said to have lost its connection once the list is known.
 */
export type WorkflowConnections = readonly GuardrailConnection[] | null | undefined;

/** The id of the connection a step calls, when it has picked one. */
export function stepConnectionId(node: WorkflowNode): string | null {
  if (node.type === 'guard') return node.guardrail?.id ?? null;
  if (node.type === 'decision') return node.decision?.id ?? null;
  return null;
}

/** True when the list is known and the connection is not in it any more. */
export function connectionGone(id: string | null, connections: WorkflowConnections): boolean {
  if (!id || !connections) return false;
  return !connections.some((connection) => connection.id === id);
}

/** True for a step whose guardrail or decision model was removed from the account. */
export function stepConnectionGone(node: WorkflowNode, connections: WorkflowConnections): boolean {
  return connectionGone(stepConnectionId(node), connections);
}

/** What must be fixed on the steps whose connection is gone, in the words of the other issues. */
export function connectionIssues(
  definition: WorkflowDefinition,
  connections: WorkflowConnections,
): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  for (const node of definition.nodes) {
    if (!stepConnectionGone(node, connections)) continue;
    const guard = node.type === 'guard';
    issues.push({
      nodeId: node.id,
      port: null,
      code: guard ? 'missing_guardrail' : 'missing_decision',
      message: `${node.label || NODE_KIND_LABELS[node.type]}: its ${
        guard ? 'guardrail' : 'decision model'
      } is no longer connected, choose another one`,
    });
  }
  return issues;
}
