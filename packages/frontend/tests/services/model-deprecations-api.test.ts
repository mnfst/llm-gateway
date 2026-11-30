import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getModelDeprecations } from '../../src/services/api/model-deprecations.js';

vi.mock('../../src/services/toast-store.js', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  vi.stubGlobal('location', { origin: 'http://localhost:3000' });
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('getModelDeprecations', () => {
  it('reads GET /api/v1/model-deprecations live on every call', async () => {
    const payload = { items: [], routed: [] };
    mockFetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve(payload),
      text: () => Promise.resolve(JSON.stringify(payload)),
    }));

    await expect(getModelDeprecations()).resolves.toEqual(payload);
    await getModelDeprecations();

    // Not served from the shared GET cache: the store holds the last answer itself.
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('http://localhost:3000/api/v1/model-deprecations');
  });
});
