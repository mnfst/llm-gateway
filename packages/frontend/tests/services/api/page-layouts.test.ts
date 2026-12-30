import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchJson = vi.fn();
const mockFetchMutate = vi.fn();
vi.mock('../../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
  fetchMutate: (...args: unknown[]) => mockFetchMutate(...args),
}));

import { getPageLayout, savePageLayout } from '../../../src/services/api/page-layouts';

describe('page layouts API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads what the account arranged, never from the cache', async () => {
    const saved = { blocks: [{ id: 'chart', span: 6 }], hidden: ['keys'] };
    mockFetchJson.mockResolvedValue({ page: 'overview', saved });
    await expect(getPageLayout('overview')).resolves.toEqual(saved);
    expect(mockFetchJson).toHaveBeenCalledWith('/page-layouts/overview', undefined, {
      cache: false,
    });
  });

  it('sends the whole layout on save', async () => {
    const layout = { blocks: [{ id: 'chart', span: 6 }], hidden: [] };
    mockFetchMutate.mockResolvedValue({ page: 'overview', saved: layout });
    await savePageLayout('overview', layout);
    expect(mockFetchMutate).toHaveBeenCalledWith('/page-layouts/overview', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(layout),
    });
  });
});
