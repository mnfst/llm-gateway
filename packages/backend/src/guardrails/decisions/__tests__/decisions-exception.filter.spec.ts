import {
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
  type ArgumentsHost,
} from '@nestjs/common';
import { decisionError } from '../decision-errors';
import { DecisionsExceptionFilter } from '../decisions-exception.filter';

function answerTo(exception: HttpException): { status: number; body: unknown } {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = { switchToHttp: () => ({ getResponse: () => res }) } as unknown as ArgumentsHost;
  new DecisionsExceptionFilter().catch(exception, host);
  return { status: res.status.mock.calls[0][0] as number, body: res.json.mock.calls[0][0] };
}

describe('DecisionsExceptionFilter', () => {
  it('passes on an error that already has the shape', () => {
    const error = decisionError(404, 'model_not_found', 'Model not found', { param: 'model' });
    expect(answerTo(error)).toEqual({
      status: 404,
      body: { error: { message: 'Model not found', type: 'model_not_found', param: 'model' } },
    });
  });

  it('answers a refused key in the same shape', () => {
    expect(answerTo(new UnauthorizedException('Invalid API key'))).toEqual({
      status: 401,
      body: { error: { message: 'Invalid API key', type: 'auth_error' } },
    });
  });

  it('answers a rate limit and any other refusal in the same shape', () => {
    expect(answerTo(new HttpException('Too Many Requests', 429))).toEqual({
      status: 429,
      body: { error: { message: 'Too Many Requests', type: 'rate_limit_error' } },
    });
    expect(answerTo(new HttpException('Subscription required', 402))).toEqual({
      status: 402,
      body: { error: { message: 'Subscription required', type: 'insufficient_quota' } },
    });
    expect(answerTo(new HttpException('Payload too large', 413))).toEqual({
      status: 413,
      body: { error: { message: 'Payload too large', type: 'invalid_request_error' } },
    });
  });

  it('says nothing of what broke inside', () => {
    expect(answerTo(new ServiceUnavailableException('database pg-1 is down'))).toEqual({
      status: 503,
      body: {
        error: {
          message: 'Manifest encountered an internal error. Try again shortly.',
          type: 'server_error',
        },
      },
    });
  });
});
