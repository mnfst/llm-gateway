import { beforeEach, vi } from 'vitest';
import { invalidateAll } from '../src/services/api/cache';

// The dashboard asks the backend which providers to offer. By default tests
// get the catalog the bundled copy would give: every provider with setup code.
// Read on the first call, so the catalog sees a test's own mock of the providers.
vi.mock('../src/services/api/provider-catalog', () => {
  return {
    getProviderCatalog: vi.fn(async () =>
      (await import('./helpers/provider-catalog')).defaultProviderCatalog(),
    ),
    refreshModelCatalog: vi.fn(() =>
      Promise.resolve({
        applied: false,
        enabled: true,
        loaded: true,
        version: 1,
        fetchedAt: null,
        lastError: null,
      }),
    ),
  };
});

// The SWR GET cache (src/services/api/cache.ts) is a module-level singleton that
// persists across tests in the same file. Reset it before every test so a cached
// payload from one test never satisfies a GET in another (test isolation), the
// same way fetch mocks are reset between tests.
beforeEach(async () => {
  // Loaded ahead, so the first read of the provider catalog in a test is quick.
  // A test whose mocks cannot build it does not need it.
  await import('./helpers/provider-catalog').catch(() => undefined);
  // Also marks the provider catalog stale (provider-catalog-store listens), so
  // each test's first load fetches through that test's mocks.
  invalidateAll();
});
