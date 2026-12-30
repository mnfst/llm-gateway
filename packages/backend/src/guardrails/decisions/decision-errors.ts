import { HttpException, HttpStatus } from '@nestjs/common';
import type { ManifestErrorCode } from '../../common/errors/error-codes';
import type { ManifestError } from '../../common/errors/manifest-error';
import { describeCheckError } from '../guardrail-check.service';
import { GuardrailCheckError } from '../guardrail-check.types';

export type DecisionErrorType =
  | 'auth_error'
  | 'invalid_request_error'
  | 'model_not_found'
  | 'upstream_error'
  | 'insufficient_quota'
  | 'rate_limit_error'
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

/** The `code` of the refusals a client may want to tell apart. */
const REFUSAL_CODES: Partial<Record<ManifestErrorCode, string>> = {
  M200: 'limit_exceeded',
  M204: 'PLAN_LIMIT_REQUESTS',
};

/** The `type` of an error that carries none of its own, from its status. */
export function errorTypeOf(status: number): DecisionErrorType {
  if (status === HttpStatus.UNAUTHORIZED) return 'auth_error';
  if (status === HttpStatus.PAYMENT_REQUIRED) return 'insufficient_quota';
  if (status === HttpStatus.TOO_MANY_REQUESTS) return 'rate_limit_error';
  return status >= 500 ? 'server_error' : 'invalid_request_error';
}

/**
 * A call Manifest refused before it asked anyone, with the status and the
 * text the rest of `/v1` gives: 429 for a rate or concurrency limit, 402 for
 * the plan or a limit of the key.
 */
export function decisionRefusal(error: ManifestError): HttpException {
  const status = error.getStatus();
  const code = REFUSAL_CODES[error.code];
  return decisionError(status, errorTypeOf(status), error.message, code ? { code } : {});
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
