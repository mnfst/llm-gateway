import { describe, it, expect } from 'vitest';
import { createRoot, createSignal } from 'solid-js';
import { ApiError } from '../../src/services/api/core';
import { createTagFilterGuard } from '../../src/services/tag-filter-guard';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createTagFilterGuard (LEAD-D15)', () => {
  it('keeps the source false while the URL filter is invalid, so no call goes out', () => {
    createRoot((dispose) => {
      const [urlError, setUrlError] = createSignal<string | null>('Bad filter.');
      const guard = createTagFilterGuard(urlError, () => 'scope');
      const [source] = guard.args(
        () => ({ range: '7d' }),
        async () => 1,
      );
      expect(source()).toBe(false);
      expect(guard.problem()).toBe('Bad filter.');
      setUrlError(null);
      expect(source()).toEqual({ range: '7d' });
      expect(guard.problem()).toBeNull();
      dispose();
    });
  });

  it('turns a 400 answer into the problem and clears it on a new scope', async () => {
    let dispose!: () => void;
    let setScope!: (value: string) => void;
    let guard!: ReturnType<typeof createTagFilterGuard>;
    createRoot((d) => {
      dispose = d;
      const [scope, set] = createSignal('a');
      setScope = set;
      guard = createTagFilterGuard(() => null, scope);
    });
    const [, fetcher] = guard.args(
      () => 'source',
      async () => {
        throw new ApiError(400, JSON.stringify({ message: ['The value of "team" is empty.'] }));
      },
    );
    await expect(fetcher('source')).resolves.toBeUndefined();
    expect(guard.problem()).toBe('The value of "team" is empty.');
    setScope('b');
    await flush();
    expect(guard.problem()).toBeNull();
    dispose();
  });

  it('ignores a 400 that answers a scope the page has since left', async () => {
    let dispose!: () => void;
    let setScope!: (value: string) => void;
    let guard!: ReturnType<typeof createTagFilterGuard>;
    createRoot((d) => {
      dispose = d;
      const [scope, set] = createSignal('a');
      setScope = set;
      guard = createTagFilterGuard(() => null, scope);
    });
    let reject!: (error: unknown) => void;
    const [, fetcher] = guard.args(
      () => 'source',
      () =>
        new Promise<number>((_resolve, fail) => {
          reject = fail;
        }),
    );
    const pending = fetcher('source');
    setScope('b');
    await flush();
    reject(new ApiError(400, JSON.stringify({ message: ['The value of "team" is empty.'] })));
    await expect(pending).resolves.toBeUndefined();
    expect(guard.problem()).toBeNull();
    dispose();
  });

  it('passes answers through and rethrows every other error', async () => {
    const guard = createRoot(() =>
      createTagFilterGuard(
        () => null,
        () => 'scope',
      ),
    );
    await expect(guard.fetcher(async (n: number) => n + 1)(1)).resolves.toBe(2);
    const failing = guard.fetcher(async () => {
      throw new ApiError(500, 'boom');
    });
    await expect(failing(undefined)).rejects.toThrow('boom');
    expect(guard.problem()).toBeNull();
  });
});
