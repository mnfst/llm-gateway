import { HttpException, HttpStatus } from '@nestjs/common';
import { describeCheckError } from '../guardrail-check.service';
import { GuardrailCheckError } from '../guardrail-check.types';

export type DecisionErrorType =
  | 'invalid_request_error'
  | 'model_not_found'
  | 'upstream_error'
  | 'insufficient_quota'
  | 'server_error';

export interface DecisionErrorBody {
  error: { message: string; type: string; param?: string; code?: string };
}

/** An error of `POST /v1/decisions`, in the shape OpenAI clients read. */
export function decisionError(
  status: number,
  type: DecisionErrorType,
  message: string,
  extra: { param?: string; code?: string } = {},
): HttpException {
  const body: DecisionErrorBody = { error: { message, type, ...extra } };
  return new HttpException(body, status);
}

/**
 * The HTTP error for a decision that failed. It says which kind of failure,
 * never what the service answered. Null for an error that is not a
 * `GuardrailCheckError`.
 */
export function decisionFailure(error: unknown, model: string): HttpException | null {
  if (!(error instanceof GuardrailCheckError)) return null;
  const notFound = (message: string) =>
    decisionError(HttpStatus.NOT_FOUND, 'model_not_found', message, { param: 'model' });
  if (error.reason === 'model_not_found') {
    return notFound(`Model '${model}' not found: no decision model of this account serves it`);
  }
  if (error.reason === 'http_404') {
    return notFound(`Model '${model}' not found by the decision model that serves it`);
  }
  const status = error.reason === 'timeout' ? HttpStatus.GATEWAY_TIMEOUT : HttpStatus.BAD_GATEWAY;
  return decisionError(status, 'upstream_error', describeCheckError(error, 'decision model'));
}
