import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBrokenSubscriptions } from '../../src/services/api/broken-subscriptions.js';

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

describe('getBrokenSubscriptions', () => {
  it('reads GET /api/v1/providers/broken-subscriptions live on every call', async () => {
    const payload = {
      connections: [
        { id: 'conn-1', provider: 'openai', label: 'Default', failed_at: '2027-01-02T10:00:00Z' },
      ],
    };
    mockFetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve(payload),
      text: () => Promise.resolve(JSON.stringify(payload)),
    }));

    await expect(getBrokenSubscriptions()).resolves.toEqual(payload);
    await getBrokenSubscriptions();

    // Not served from the shared GET cache: a disconnected connection must go at once.
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[0]?.[0]).toBe(
      'http://localhost:3000/api/v1/providers/broken-subscriptions',
    );
  });
});
