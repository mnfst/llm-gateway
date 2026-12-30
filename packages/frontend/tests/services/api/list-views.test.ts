import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchJson = vi.fn();
const mockFetchMutate = vi.fn();
vi.mock('../../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
  fetchMutate: (...args: unknown[]) => mockFetchMutate(...args),
}));

import { changeListView, getListView } from '../../../src/services/api/list-views';

describe('list views API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads what the account arranged, never from the cache', async () => {
    const saved = { columns: [{ id: 'key' }], hidden: ['cost'] };
    mockFetchJson.mockResolvedValue({ list: 'keys', saved });
    await expect(getListView('keys')).resolves.toEqual(saved);
    expect(mockFetchJson).toHaveBeenCalledWith('/list-views/keys', undefined, { cache: false });
  });

  it('answers null for a list nobody arranged', async () => {
    mockFetchJson.mockResolvedValue({ list: 'requests', saved: null });
    await expect(getListView('requests')).resolves.toBeNull();
  });

  it('sends one change as an action', async () => {
    mockFetchMutate.mockResolvedValue({ list: 'keys', saved: null });
    await changeListView('keys', { action: 'hide', column: 'tag:team' });
    expect(mockFetchMutate).toHaveBeenCalledWith('/list-views/keys', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'hide', column: 'tag:team' }),
    });
  });
});
