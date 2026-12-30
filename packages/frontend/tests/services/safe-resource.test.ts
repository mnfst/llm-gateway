import { describe, it, expect, vi } from 'vitest';
import { createRoot } from 'solid-js';
import { createSafeResource } from '../../src/services/safe-resource';

describe('createSafeResource', () => {
  it('answers undefined after a failure, keeps the error, and reads the data once a retry works', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue('data');
    const [resource, { refetch }] = createRoot(() => createSafeResource<string>(fetcher));
    expect(resource.loading).toBe(true);

    await vi.waitFor(() => expect(resource.state).toBe('errored'));
    expect(resource()).toBeUndefined();
    expect(resource.latest).toBeUndefined();
    expect(resource.error.message).toBe('down');

    await refetch();
    expect(resource()).toBe('data');
    expect(resource.latest).toBe('data');
    expect(resource.error).toBeUndefined();
  });
});
