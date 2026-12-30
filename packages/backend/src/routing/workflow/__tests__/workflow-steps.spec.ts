import { failureReason, usageDetail, withTimeout } from '../workflow-steps';

describe('failureReason', () => {
  it('keeps a short machine token', () => {
    expect(failureReason(new Error('no_model'))).toBe('no_model');
  });

  it.each([[new Error('Leaked: jane@acme.com')], [new Error('')], ['timeout'], [undefined]])(
    'hides anything else behind "error": %p',
    (error) => {
      expect(failureReason(error)).toBe('error');
    },
  );
});

describe('withTimeout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('returns the answer and clears its timer', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 100)).resolves.toBe('ok');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('passes a failure on', async () => {
    await expect(withTimeout(Promise.reject(new Error('http_500')), 100)).rejects.toThrow(
      'http_500',
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('fails with "timeout" after the limit, and swallows the late failure', async () => {
    let reject: (error: Error) => void = () => undefined;
    const call = new Promise<string>((_, fail) => (reject = fail));
    const outcome = expect(withTimeout(call, 100)).rejects.toThrow('timeout');
    await jest.advanceTimersByTimeAsync(100);
    await outcome;
    reject(new Error('late'));
    await jest.advanceTimersByTimeAsync(0);
  });
});

describe('usageDetail', () => {
  it('sums tokens and keeps an unknown cost as null', () => {
    const usage = { calls: 1, inputTokens: 10, outputTokens: 2, costUsd: null };
    expect(usageDetail(usage)).toEqual({ tokens: 12, costUsd: null });
    expect(usageDetail(undefined)).toEqual({});
  });
});
