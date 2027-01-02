import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
vi.mock('../../src/services/api/broken-subscriptions.js', () => ({
  getBrokenSubscriptions: (...args: unknown[]) => mockGet(...args),
}));

import {
  brokenSubscriptions,
  refreshBrokenSubscriptions,
  resetBrokenSubscriptionsStore,
} from '../../src/services/broken-subscriptions-store.js';

const connection = (id = 'conn-1') => ({
  id,
  provider: 'openai',
  label: 'Default',
  failed_at: '2027-01-02T10:00:00.000Z',
});

describe('broken subscriptions store', () => {
  beforeEach(() => {
    mockGet.mockReset();
    resetBrokenSubscriptionsStore();
  });

  it('is empty before the first fetch', () => {
    expect(brokenSubscriptions()).toEqual([]);
  });

  it('serves what the endpoint returned', async () => {
    mockGet.mockResolvedValue({ connections: [connection()] });

    await refreshBrokenSubscriptions();

    expect(brokenSubscriptions()).toEqual([connection()]);
  });

  it('keeps the previous answer when a refresh fails', async () => {
    resetBrokenSubscriptionsStore([connection()]);
    mockGet.mockRejectedValue(new Error('offline'));

    await expect(refreshBrokenSubscriptions()).resolves.toBeUndefined();

    expect(brokenSubscriptions()).toEqual([connection()]);
  });

  it('shares one request between concurrent callers, then runs one more', async () => {
    let release: (value: { connections: unknown[] }) => void = () => undefined;
    mockGet.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    mockGet.mockResolvedValueOnce({ connections: [] });

    const first = refreshBrokenSubscriptions();
    const second = refreshBrokenSubscriptions();
    expect(second).toBe(first);
    expect(mockGet).toHaveBeenCalledTimes(1);

    // Still listed by the request in flight; the one that follows sees it gone.
    release({ connections: [connection()] });
    await first;
    await vi.waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(brokenSubscriptions()).toEqual([]));
  });
});
