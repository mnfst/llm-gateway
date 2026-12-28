import { PricingSyncService } from './pricing-sync.service';

// Edge-case coverage for PricingSyncService that does not fit cleanly into the
// main spec file (which is already long). Split out to keep the primary spec
// focused. The primary spec is `pricing-sync.service.spec.ts`.

let fetchSpy: jest.SpyInstance;

describe('PricingSyncService edge cases', () => {
  let service: PricingSyncService;

  beforeEach(() => {
    service = new PricingSyncService();
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  describe('refreshCache fetch timeout', () => {
    // Simulates a real upstream stall: the signal fires (because the abort
    // timer expired upstream) and res.json() rejects with AbortError. We pin
    // the exact contract that the catch handler:
    //  - returns null from fetchOpenRouterModels
    //  - causes refreshCache to return 0
    //  - logs an error
    //  - does not mutate cache or lastFetchedAt
    it('returns 0 and logs when res.json() rejects with AbortError mid-parse', async () => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => {
          throw abortErr;
        },
      } as unknown as Response);

      const loggerSpy = jest.spyOn(service['logger'], 'error').mockImplementation();
      try {
        const count = await service.refreshCache();

        expect(count).toBe(0);
        expect(loggerSpy).toHaveBeenCalledWith(
          expect.stringMatching(/Failed to fetch OpenRouter models.*AbortError/),
        );
        // No cache mutation on abort.
        expect(service.getAll().size).toBe(0);
        expect(service.getLastFetchedAt()).toBeNull();
      } finally {
        loggerSpy.mockRestore();
      }
    });

    // Verify clearTimeout is called on the abort timer regardless of which
    // branch wins (success or thrown). If clearTimeout was moved out of
    // finally and the throw branch leaked the timer, the test below would
    // see a missing call.
    it('clears the abort timer on successful fetch (no leaked handles)', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      fetchSpy.mockResolvedValue({
        ok: true,
        json: async () => ({ data: [] }),
      } as unknown as Response);

      try {
        await service.refreshCache();
        expect(clearTimeoutSpy).toHaveBeenCalled();
      } finally {
        clearTimeoutSpy.mockRestore();
      }
    });

    it('clears the abort timer when fetch throws (no leaked handles)', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      fetchSpy.mockRejectedValue(new Error('network down'));

      const loggerSpy = jest.spyOn(service['logger'], 'error').mockImplementation();
      try {
        const count = await service.refreshCache();
        expect(count).toBe(0);
        expect(clearTimeoutSpy).toHaveBeenCalled();
      } finally {
        loggerSpy.mockRestore();
        clearTimeoutSpy.mockRestore();
      }
    });
  });

  describe('refreshCache concurrency', () => {
    // The service is invoked by both the @Cron decorator (daily) and by
    // manual triggers so concurrent calls are possible. Two parallel calls
    // each compute their own newCache, and the last assignment to
    // `this.cache` wins. This test pins the contract: the final cache is
    // one of the two complete result sets — never a half-merged
    // intermediate. If a future change introduces shared mutable state
    // inside refreshCache, this test will start failing.
    it('handles two parallel refreshCache calls without corrupting the cache', async () => {
      const respA = {
        ok: true,
        json: async () => ({
          data: [{ id: 'openai/gpt-A', pricing: { prompt: '0.001', completion: '0.002' } }],
        }),
      } as unknown as Response;
      const respB = {
        ok: true,
        json: async () => ({
          data: [{ id: 'openai/gpt-B', pricing: { prompt: '0.003', completion: '0.004' } }],
        }),
      } as unknown as Response;

      fetchSpy.mockResolvedValueOnce(respA).mockResolvedValueOnce(respB);

      const [countA, countB] = await Promise.all([service.refreshCache(), service.refreshCache()]);

      expect(countA).toBe(1);
      expect(countB).toBe(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Whichever assignment landed last owns the cache. The other entry
      // must not be present, and the cache size must equal the size of one
      // complete fetch (never the union — that would prove the cache was
      // mutated mid-flight).
      const all = service.getAll();
      expect(all.size).toBe(1);
      const hasA = all.has('openai/gpt-A');
      const hasB = all.has('openai/gpt-B');
      expect(hasA !== hasB).toBe(true);
    });

    // If one of two concurrent refreshes fails (e.g. transient 503), the
    // other must still populate the cache. The failure must not clobber a
    // successful sibling's writes because the failure branch returns early
    // before assigning this.cache.
    it('does not clobber the cache when a concurrent refresh fails', async () => {
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [{ id: 'openai/gpt-good', pricing: { prompt: '0.001', completion: '0.002' } }],
        }),
      } as unknown as Response);
      fetchSpy.mockResolvedValueOnce({ ok: false, status: 503 } as unknown as Response);

      const loggerSpy = jest.spyOn(service['logger'], 'error').mockImplementation();
      try {
        const [countA, countB] = await Promise.all([
          service.refreshCache(),
          service.refreshCache(),
        ]);

        // One call saw the good response (count=1), the other saw 503 (count=0).
        expect(new Set([countA, countB])).toEqual(new Set([0, 1]));

        // The good model must be present regardless of completion order —
        // the 503 branch returns early before reassigning this.cache.
        expect(service.getAll().has('openai/gpt-good')).toBe(true);
        expect(service.getAll().size).toBe(1);
      } finally {
        loggerSpy.mockRestore();
      }
    });
  });
});
