import type {
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowRunResult,
  WorkflowState,
  WorkflowTestInput,
  WorkflowTestResult,
} from 'manifest-shared';
import { fetchJson, fetchMutate, routingPath } from './core.js';

export type {
  WorkflowDefinition,
  WorkflowRunRecord,
  WorkflowRunResult,
  WorkflowState,
  WorkflowTestInput,
  WorkflowTestResult,
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** The steps of a key's routing. Never cached: the canvas edits what it reads. */
export function getWorkflow(agentName: string) {
  return fetchJson<WorkflowState>(routingPath(agentName, 'workflow'), undefined, { cache: false });
}

/**
 * Saves the steps of a key: from then on its requests go through them.
 * `loadedAt` is the `updated_at` of the workflow as it was loaded (null: never
 * saved). The server refuses the save, with a 409, when someone saved since.
 */
export function saveWorkflow(
  agentName: string,
  definition: WorkflowDefinition,
  loadedAt: string | null,
) {
  return fetchMutate<WorkflowState>(routingPath(agentName, 'workflow'), {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ definition, updated_at: loadedAt }),
  });
}

/**
 * Deletes the saved steps of a key. It answers what the key is left with: its
 * default route, and one branch per custom tier that is on.
 */
export function resetWorkflow(agentName: string) {
  return fetchMutate<WorkflowState>(routingPath(agentName, 'workflow'), { method: 'DELETE' });
}

/** Runs the steps before the model on a sample message. The model itself is not called. */
export function testWorkflow(agentName: string, input: WorkflowTestInput) {
  return fetchMutate<WorkflowTestResult>(routingPath(agentName, 'workflow/test'), {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(input),
  });
}

export function getWorkflowRuns(agentName: string, limit = 20) {
  return fetchJson<WorkflowRunRecord[]>(
    routingPath(agentName, 'workflow/runs'),
    { limit: String(limit) },
    { cache: false },
  );
}

/** The steps one request went through; null when no workflow ran for it. */
export function getWorkflowRunOfRequest(requestId: string) {
  return fetchJson<{ run: WorkflowRunRecord | null }>(
    `/workflow-runs/by-request/${encodeURIComponent(requestId)}`,
  ).then((answer) => answer.run);
}
