import { GuardrailCheckError } from '../guardrail-check.types';
import { callSignal, callWithSecondTry, secondTryDelay } from '../guardrail-connection-access';

const failure = (reason: string) => new GuardrailCheckError(reason);
/** A call that never answers, and fails as a client does when its signal fires. */
const silent = (signal: AbortSignal) =>
  new Promise<string>((_, reject) => {
    signal.addEventListener('abort', () => reject(failure('timeout')));
  });
const later = <T>(ms: number, value: T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

describe('callSignal', () => {
  it('fires at the time limit, or when the caller gives up', async () => {
    const own = callSignal(10);
    await later(40, null);
    expect(own.aborted).toBe(true);
    const caller = new AbortController();
    const both = callSignal(10_000, caller.signal);
    expect(both.aborted).toBe(false);
    caller.abort();
    expect(both.aborted).toBe(true);
  });
});

describe('callWithSecondTry', () => {
  it('answers the first try and makes no other call', async () => {
    const call = jest.fn().mockResolvedValue('clean');
    expect(await callWithSecondTry(1000, undefined, call)).toBe('clean');
    await later(20, null);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
  });

  it.each(['timeout', 'network', 'http_503', 'http_408'])(
    'tries again at once after a first %s',
    async (reason) => {
      const call = jest.fn().mockRejectedValueOnce(failure(reason)).mockResolvedValue('clean');
      expect(await callWithSecondTry(1000, undefined, call)).toBe('clean');
      expect(call).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['a refused key', failure('http_401')],
    // Asking a rate-limited service again at once adds to its load.
    ['a rate limit', failure('http_429')],
    ['an answer it cannot read', failure('unreadable')],
    ['an unexpected error', new Error('boom')],
  ])('does not try again after %s', async (_, error) => {
    const call = jest.fn().mockRejectedValue(error);
    await expect(callWithSecondTry(1000, undefined, call)).rejects.toBe(error);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('gives up after two tries, with the first failure', async () => {
    const first = failure('http_503');
    const call = jest.fn().mockRejectedValueOnce(first).mockRejectedValue(failure('http_429'));
    await expect(callWithSecondTry(1000, undefined, call)).rejects.toBe(first);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('never makes a third try: a second one that stays silent is waited for alone', async () => {
    const first = failure('http_503');
    const call = jest
      .fn<Promise<string>, [AbortSignal]>()
      .mockRejectedValueOnce(first)
      .mockImplementation(silent);
    await expect(callWithSecondTry(60, undefined, call)).rejects.toBe(first);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('starts a second try beside a first one that stays silent, and drops the loser', async () => {
    const signals: AbortSignal[] = [];
    const call = jest.fn((signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1 ? silent(signal) : later(5, 'clean');
    });
    const started = Date.now();
    expect(await callWithSecondTry(200, undefined, call)).toBe('clean');
    expect(Date.now() - started).toBeGreaterThanOrEqual(70);
    expect(call).toHaveBeenCalledTimes(2);
    expect(signals[0].aborted).toBe(true);
  });

  describe('without a second try beside the first', () => {
    it('sends a silent call once, and fails at the time limit', async () => {
      const call = jest.fn(silent);
      await expect(callWithSecondTry(50, undefined, call, false)).rejects.toMatchObject({
        reason: 'timeout',
      });
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('lets a slow call answer, alone', async () => {
      const call = jest.fn(() => later(60, 'slow but there'));
      expect(await callWithSecondTry(100, undefined, call, false)).toBe('slow but there');
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('still tries again at once after a passing failure', async () => {
      const call = jest.fn().mockRejectedValueOnce(failure('http_503')).mockResolvedValue('clean');
      expect(await callWithSecondTry(1000, undefined, call, false)).toBe('clean');
      expect(call).toHaveBeenCalledTimes(2);
    });
  });

  it('waits a part of the limit for the second try, and never long', () => {
    expect(secondTryDelay(200)).toBe(80);
    expect(secondTryDelay(5000)).toBe(2000);
    expect(secondTryDelay(15_000)).toBe(2500);
    expect(secondTryDelay(60_000)).toBe(2500);
  });

  it('lets a slow first try answer while the second one runs', async () => {
    let calls = 0;
    const call = jest.fn((signal: AbortSignal) => {
      calls += 1;
      return calls === 1 ? later(60, 'slow but there') : silent(signal);
    });
    expect(await callWithSecondTry(100, undefined, call)).toBe('slow but there');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('answers with the first of two tries, and ignores what the other answers later', async () => {
    let calls = 0;
    const call = jest.fn(() => {
      calls += 1;
      return calls === 1 ? later(70, 'late') : later(5, 'first');
    });
    expect(await callWithSecondTry(100, undefined, call)).toBe('first');
    await later(60, null);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('fails with a timeout when nothing answers within the limit', async () => {
    const call = jest.fn(silent);
    await expect(callWithSecondTry(50, undefined, call)).rejects.toMatchObject({
      reason: 'timeout',
    });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('makes no second try once the caller has given up', async () => {
    const call = jest.fn(silent);
    const caller = new AbortController();
    const pending = callWithSecondTry(10_000, caller.signal, call);
    caller.abort();
    await expect(pending).rejects.toMatchObject({ reason: 'timeout' });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting for a second try when the first fails for good meanwhile', async () => {
    let calls = 0;
    const call = jest.fn(() => {
      calls += 1;
      if (calls === 1) return later(40, null).then(() => Promise.reject(failure('http_401')));
      return later(40, 'clean');
    });
    expect(await callWithSecondTry(50, undefined, call)).toBe('clean');
  });
});
