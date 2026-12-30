import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchJson = vi.fn();
const mockFetchMutate = vi.fn();
vi.mock('../../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => mockFetchJson(...args),
  fetchMutate: (...args: unknown[]) => mockFetchMutate(...args),
}));

import {
  decideWorkflowReview,
  getWorkflowReview,
  listWorkflowReviews,
} from '../../../src/services/api/workflow-reviews';

const FRESH = { cache: false };

describe('workflow reviews API', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists every review of the account when nothing is asked for, never from the cache', async () => {
    mockFetchJson.mockResolvedValue({ reviews: [], pending: 0 });
    await expect(listWorkflowReviews()).resolves.toEqual({ reviews: [], pending: 0 });
    expect(mockFetchJson).toHaveBeenCalledWith(
      '/workflow-reviews',
      { status: undefined, agent_name: undefined, limit: undefined },
      FRESH,
    );
  });

  it('lists the reviews of one key in one state, up to a limit', async () => {
    mockFetchJson.mockResolvedValue({ reviews: [{ id: 'r1' }], pending: 3 });
    await listWorkflowReviews({ status: 'pending', agentName: 'support', limit: 50 });
    expect(mockFetchJson).toHaveBeenCalledWith(
      '/workflow-reviews',
      { status: 'pending', agent_name: 'support', limit: '50' },
      FRESH,
    );
  });

  it('reads one review with its answer, with its id encoded', async () => {
    mockFetchJson.mockResolvedValue({ id: 'a/b', text: 'held' });
    await expect(getWorkflowReview('a/b')).resolves.toEqual({ id: 'a/b', text: 'held' });
    expect(mockFetchJson).toHaveBeenCalledWith('/workflow-reviews/a%2Fb', undefined, FRESH);
  });

  it.each(['approve', 'reject'] as const)(
    'sends the decision "%s" without a toast: the panel shows a refusal itself',
    async (decision) => {
      mockFetchMutate.mockResolvedValue({ id: 'r1', status: 'approved' });
      await expect(decideWorkflowReview('r1', decision)).resolves.toEqual({
        id: 'r1',
        status: 'approved',
      });
      expect(mockFetchMutate).toHaveBeenCalledWith(
        '/workflow-reviews/r1/decision',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        },
        { silent: true },
      );
    },
  );
});
