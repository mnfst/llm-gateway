import { describe, expect, it } from 'vitest';
import { formatErrorClass } from '../../src/services/formatters';
import {
  WORKFLOW_STOP_HINTS,
  WORKFLOW_STOP_LABELS,
  isPlanRequestLimitMessage,
  workflowStopOf,
} from '../../src/services/message-error-taxonomy';

describe('isPlanRequestLimitMessage', () => {
  it('detects new plan request-limit rows', () => {
    expect(
      isPlanRequestLimitMessage({
        error_origin: 'policy',
        error_class: 'plan_request_limit_exceeded',
        error_http_status: 402,
      }),
    ).toBe(true);
  });

  it('keeps legacy plan request-limit rows upgrade-compatible', () => {
    expect(
      isPlanRequestLimitMessage({
        error_origin: 'policy',
        error_class: 'limit_exceeded',
        routing_reason: 'limit_exceeded',
        error_http_status: 402,
      }),
    ).toBe(true);
  });

  it('does not treat user-configured Limits as plan quota', () => {
    expect(
      isPlanRequestLimitMessage({
        error_origin: 'policy',
        error_class: 'limit_exceeded',
        error_http_status: 429,
      }),
    ).toBe(false);
  });

  it('does not treat provider billing errors as Manifest plan quota', () => {
    expect(
      isPlanRequestLimitMessage({
        error_origin: 'provider',
        error_class: 'billing',
        error_http_status: 402,
      }),
    ).toBe(false);
  });
});

describe('workflowStopOf', () => {
  it('tells a request a step stopped by its code, or by its class on an older row', () => {
    expect(workflowStopOf({ error_code: 'M205' })).toBe('stopped');
    expect(workflowStopOf({ error_code: null, error_class: 'guardrail_blocked' })).toBe('stopped');
  });

  it('tells a workflow that could not run the same way', () => {
    expect(workflowStopOf({ error_code: 'M206' })).toBe('could_not_run');
    expect(workflowStopOf({ error_class: 'workflow_failed' })).toBe('could_not_run');
  });

  it('answers null for every other request', () => {
    expect(workflowStopOf({})).toBeNull();
    expect(workflowStopOf({ error_code: 'M200', error_class: 'limit_exceeded' })).toBeNull();
    expect(workflowStopOf({ error_code: null, error_class: 'rate_limit' })).toBeNull();
  });

  it('names both in the words the error classes have everywhere else', () => {
    expect(WORKFLOW_STOP_LABELS.stopped).toBe(formatErrorClass('guardrail_blocked'));
    expect(WORKFLOW_STOP_LABELS.could_not_run).toBe(formatErrorClass('workflow_failed'));
    expect(WORKFLOW_STOP_LABELS).toEqual({
      stopped: 'Stopped by the workflow',
      could_not_run: 'Workflow could not run',
    });
    expect(Object.keys(WORKFLOW_STOP_HINTS)).toEqual(Object.keys(WORKFLOW_STOP_LABELS));
  });
});
