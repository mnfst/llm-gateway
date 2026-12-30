import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response as ExpressResponse } from 'express';
import { isPlainObject } from '../guardrail-input';
import type { DecisionErrorBody } from './decision-errors';

function errorType(status: number): string {
  if (status === 401) return 'auth_error';
  if (status === 429) return 'rate_limit_error';
  return status >= 500 ? 'server_error' : 'invalid_request_error';
}

/**
 * Answers every error of `POST /v1/decisions` as `{ error: { message, type } }`,
 * the ones the key guard and the rate limit raise included.
 */
@Catch(HttpException)
export class DecisionsExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<ExpressResponse>();
    const status = exception.getStatus();
    const body = exception.getResponse();
    if (isPlainObject(body) && isPlainObject(body.error)) {
      res.status(status).json(body);
      return;
    }
    const message =
      status >= 500
        ? 'Manifest encountered an internal error. Try again shortly.'
        : exception.message;
    const answer: DecisionErrorBody = { error: { message, type: errorType(status) } };
    res.status(status).json(answer);
  }
}
