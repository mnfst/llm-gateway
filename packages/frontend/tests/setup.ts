import { beforeEach, vi } from 'vitest';
import { invalidateAll } from '../src/services/api/cache';

// The dashboard asks the backend which providers to offer. By default tests
// get the catalog the bundled copy would give: every provider with setup code.
vi.mock('../src/services/api/provider-catalog', async () => {
  const { defaultProviderCatalog } = await import('./helpers/provider-catalog');
  return {
    getProviderCatalog: vi.fn(() => Promise.resolve(defaultProviderCatalog())),
    connectCatalogProvider: vi.fn(() =>
      Promise.resolve({ id: 'cp-1', name: 'Acme', provider: 'custom:cp-1' }),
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
beforeEach(() => {
  // Also marks the provider catalog stale (provider-catalog-store listens), so
  // each test's first load fetches through that test's mocks.
  invalidateAll();
});
