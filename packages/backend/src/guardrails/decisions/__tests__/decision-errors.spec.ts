import { formatManifestError } from '../../../common/errors/error-codes';
import { ManifestError } from '../../../common/errors/manifest-error';
import { GuardrailCheckError } from '../../guardrail-check.types';
import { decisionError, decisionFailure, decisionRefusal, errorTypeOf } from '../decision-errors';

const failure = (reason: string) => {
  const error = decisionFailure(new GuardrailCheckError(reason), 'jev-latest');
  return { status: error?.getStatus(), body: error?.getResponse() };
};

describe('decision errors', () => {
  it('builds an error in the shape OpenAI clients read', () => {
    const error = decisionError(400, 'invalid_request_error', 'model must be a text', {
      param: 'model',
    });
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toEqual({
      error: { message: 'model must be a text', type: 'invalid_request_error', param: 'model' },
    });
    expect(decisionError(500, 'server_error', 'oops').getResponse()).toEqual({
      error: { message: 'oops', type: 'server_error' },
    });
  });

  it.each(['model_not_found', 'http_404'])('answers 404 for "%s"', (reason) => {
    const { status, body } = failure(reason);
    expect(status).toBe(404);
    expect(body).toEqual({
      error: {
        message: expect.stringContaining("Model 'jev-latest' not found"),
        type: 'model_not_found',
        param: 'model',
      },
    });
  });

  it('answers 504 when the decision model did not answer in time', () => {
    expect(failure('timeout')).toEqual({
      status: 504,
      body: {
        error: { message: 'The decision model did not answer in time', type: 'upstream_error' },
      },
    });
  });

  it.each([
    ['http_401', 'The decision model refused the API key (HTTP 401)'],
    ['http_500', 'The decision model answered an error (HTTP 500)'],
    ['network', 'The decision model could not be reached'],
    ['unreadable', 'The decision model answered something Manifest could not read'],
    ['invalid_settings', expect.stringContaining('of this decision model can no longer be used')],
  ])('answers 502 for "%s"', (reason, message) => {
    expect(failure(reason)).toEqual({
      status: 502,
      body: { error: { message, type: 'upstream_error' } },
    });
  });

  it('leaves any other error to its caller', () => {
    expect(decisionFailure(new Error('boom'), 'jev-latest')).toBeNull();
  });

  it.each([
    [401, 'auth_error'],
    [402, 'insufficient_quota'],
    [429, 'rate_limit_error'],
    [413, 'invalid_request_error'],
    [503, 'server_error'],
  ])('gives a %d the type "%s"', (status, type) => {
    expect(errorTypeOf(status)).toBe(type);
  });

  it.each(['M201', 'M202', 'M203'] as const)(
    'answers 429 with the text of %s, and no code',
    (code) => {
      const refusal = decisionRefusal(new ManifestError(code, 429));
      expect(refusal.getStatus()).toBe(429);
      expect(refusal.getResponse()).toEqual({
        error: { message: formatManifestError(code), type: 'rate_limit_error' },
      });
    },
  );

  it.each([
    ['M200', 'limit_exceeded'],
    ['M204', 'PLAN_LIMIT_REQUESTS'],
  ] as const)('answers 402 with the text of %s and the code "%s"', (code, named) => {
    const refusal = decisionRefusal(new ManifestError(code, 402));
    expect(refusal.getStatus()).toBe(402);
    expect(refusal.getResponse()).toEqual({
      error: { message: formatManifestError(code), type: 'insufficient_quota', code: named },
    });
  });
});
