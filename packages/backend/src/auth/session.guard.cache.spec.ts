jest.mock('better-auth/node', () => ({
  fromNodeHeaders: jest.fn((headers: Record<string, string>) => headers),
}));

jest.mock('./auth.instance', () => ({
  auth: {
    api: {
      getSession: jest.fn(),
    },
  },
}));

import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SessionGuard } from './session.guard';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { auth } = require('./auth.instance');

function createMockContext(overrides: { ip?: string; headers?: Record<string, string> }): {
  context: ExecutionContext;
  request: Record<string, unknown>;
} {
  const peerIp = overrides.ip ?? '127.0.0.1';
  const request: Record<string, unknown> = {
    ip: peerIp,
    socket: { remoteAddress: peerIp },
    headers: overrides.headers ?? {},
  };

  const context = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { context, request };
}

describe('SessionGuard — cache edge cases', () => {
  let guard: SessionGuard;
  let reflector: Reflector;

  beforeEach(() => {
    reflector = new Reflector();
    const tenantCache = {
      resolve: jest.fn().mockResolvedValue('tenant-1'),
      ensureForUser: jest.fn(),
      invalidate: jest.fn(),
    };
    guard = new SessionGuard(reflector, tenantCache as never);
    jest.clearAllMocks();
  });

  afterEach(() => {
    guard.onModuleDestroy();
  });

  describe('whitespace-only cookie header', () => {
    it('produces a different cache key than an empty cookie header', async () => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
      const mockSession = {
        user: { id: 'u-x', name: 'X', email: 'x@test.com' },
        session: { id: 's-x' },
      };
      (auth.api.getSession as jest.Mock).mockResolvedValue(mockSession);

      // Empty string: skips cache entirely (length === 0 → cacheKey is null)
      await guard.canActivate(createMockContext({ headers: { cookie: '' } }).context);
      await guard.canActivate(createMockContext({ headers: { cookie: '' } }).context);
      expect(auth.api.getSession).toHaveBeenCalledTimes(2);

      // Whitespace-only: cached (length > 0)
      await guard.canActivate(createMockContext({ headers: { cookie: '   ' } }).context);
      await guard.canActivate(createMockContext({ headers: { cookie: '   ' } }).context);

      // Only one additional getSession call for whitespace (first stores, second hits cache)
      expect(auth.api.getSession).toHaveBeenCalledTimes(3);
    });
  });

  describe('concurrent cache eviction (parallel canActivate)', () => {
    it('preserves cache size <= MAX_CACHE_SIZE under parallel calls that trigger eviction', async () => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
      (auth.api.getSession as jest.Mock).mockImplementation(() =>
        Promise.resolve({
          user: { id: 'u-par', name: 'P', email: 'p@test.com' },
          session: { id: 's-par' },
        }),
      );

      // Shrink the cap so the test is fast and deterministic. The eviction
      // logic is the same regardless of cap (`while (size >= MAX) delete first`).
      type WritableMax = { MAX_CACHE_SIZE: number };
      const MAX = 50;
      (guard as unknown as WritableMax).MAX_CACHE_SIZE = MAX;

      // Pre-fill the cache to exactly MAX entries.
      for (let i = 0; i < MAX; i++) {
        await guard.canActivate(createMockContext({ headers: { cookie: `pre-${i}` } }).context);
      }
      type WithCache = { cache: Map<string, unknown> };
      expect((guard as unknown as WithCache).cache.size).toBe(MAX);

      // Now fire many parallel calls with DISTINCT cookies. Each will await
      // getSession (resolved on the microtask queue), then synchronously
      // call storeInCache. Because async functions interleave between
      // awaits, multiple storeInCache calls can be pending at once — this
      // exercises the eviction loop under interleaved scheduling.
      const PARALLEL = 100;
      const contexts = Array.from(
        { length: PARALLEL },
        (_, i) => createMockContext({ headers: { cookie: `par-${i}` } }).context,
      );
      await Promise.all(contexts.map((c) => guard.canActivate(c)));

      expect((guard as unknown as WithCache).cache.size).toBe(MAX);
    });

    it('keeps a recently-touched entry when parallel new inserts evict the oldest', async () => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(false);
      (auth.api.getSession as jest.Mock).mockImplementation(() =>
        Promise.resolve({
          user: { id: 'u-lru', name: 'L', email: 'l@test.com' },
          session: { id: 's-lru' },
        }),
      );

      type WritableMax = { MAX_CACHE_SIZE: number };
      const MAX = 5;
      (guard as unknown as WritableMax).MAX_CACHE_SIZE = MAX;

      // Fill the cache and capture a "recent" key by touching it last.
      for (let i = 0; i < MAX; i++) {
        await guard.canActivate(createMockContext({ headers: { cookie: `lru-${i}` } }).context);
      }
      // Touch lru-0 so it moves to the tail of insertion order.
      await guard.canActivate(createMockContext({ headers: { cookie: 'lru-0' } }).context);

      const callsBefore = (auth.api.getSession as jest.Mock).mock.calls.length;

      // Now fire parallel new inserts that should evict the now-oldest entries
      // (lru-1, lru-2, ...), NOT lru-0.
      const contexts = Array.from(
        { length: 3 },
        (_, i) => createMockContext({ headers: { cookie: `new-${i}` } }).context,
      );
      await Promise.all(contexts.map((c) => guard.canActivate(c)));

      // lru-0 should still be cached: hitting it must NOT add a getSession call.
      await guard.canActivate(createMockContext({ headers: { cookie: 'lru-0' } }).context);
      expect((auth.api.getSession as jest.Mock).mock.calls.length).toBe(callsBefore + 3);
    });
  });
});
