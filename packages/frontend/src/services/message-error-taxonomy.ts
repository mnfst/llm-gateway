export interface MessageErrorTaxonomySignals {
  error_origin?: string | null;
  error_class?: string | null;
  error_http_status?: number | null;
  routing_reason?: string | null;
}

export function isPlanRequestLimitMessage(message: MessageErrorTaxonomySignals): boolean {
  if (message.error_origin !== 'policy' || message.error_http_status !== 402) return false;
  return (
    message.error_class === 'plan_request_limit_exceeded' ||
    message.routing_reason === 'plan_request_limit_exceeded' ||
    message.error_class === 'limit_exceeded'
  );
}

/**
 * How a key's workflow ended a request: a step stopped it, or stopped or held
 * its answer (M205), or the workflow was switched on but could not run (M206).
 */
export type WorkflowStop = 'stopped' | 'could_not_run';

export interface WorkflowStopSignals {
  error_code?: string | null;
  error_class?: string | null;
}

/** Null for every other request. A row recorded before the codes existed is told by its class. */
export function workflowStopOf(message: WorkflowStopSignals): WorkflowStop | null {
  if (message.error_code === 'M205' || message.error_class === 'guardrail_blocked') {
    return 'stopped';
  }
  if (message.error_code === 'M206' || message.error_class === 'workflow_failed') {
    return 'could_not_run';
  }
  return null;
}

/** The status of such a request, in the words `formatErrorClass` has for its class. */
export const WORKFLOW_STOP_LABELS: Record<WorkflowStop, string> = {
  stopped: 'Stopped by the workflow',
  could_not_run: 'Workflow could not run',
};

/** One line on what happened, for the hover of the status and the request's details. */
export const WORKFLOW_STOP_HINTS: Record<WorkflowStop, string> = {
  stopped: "A step of this key's workflow stopped this request or its answer.",
  could_not_run:
    "This key's workflow is switched on but could not run, so the request was stopped.",
};
