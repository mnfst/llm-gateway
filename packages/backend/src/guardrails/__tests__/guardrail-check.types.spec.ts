import { GuardrailCheckError, isTransientReason, notFlagged } from '../guardrail-check.types';

describe('guardrail check types', () => {
  it('carries the reason of a failure, and nothing else', () => {
    const error = new GuardrailCheckError('http_503');
    expect(error.reason).toBe('http_503');
    expect(error.message).toBe('Guardrail check failed: http_503');
    expect(error.name).toBe('GuardrailCheckError');
  });

  it('answers a fresh "nothing found" each time', () => {
    const first = notFlagged();
    first.categories.push('changed by a caller');
    expect(notFlagged()).toEqual({ flagged: false, categories: [], entities: [] });
  });

  it.each(['timeout', 'network', 'circuit_open', 'http_408', 'http_429', 'http_500', 'http_503'])(
    'counts "%s" as a failure that passes by itself',
    (reason) => {
      expect(isTransientReason(reason)).toBe(true);
    },
  );

  it.each([
    'too_long',
    'unreadable',
    'invalid_settings',
    'not_found',
    'http_400',
    'http_401',
    'http_404',
    'http_4290',
    'http_50',
    'a timeout',
    '',
  ])('does not count "%s": the caller or the connection can cause it', (reason) => {
    expect(isTransientReason(reason)).toBe(false);
  });
});
