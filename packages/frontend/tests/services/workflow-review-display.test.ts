import { describe, expect, it, vi } from 'vitest';
import { WORKFLOW_REVIEW_STATUSES } from 'manifest-shared';

vi.mock('../../src/services/formatters.js', () => ({
  formatTime: (iso: string) => `time(${iso})`,
}));

import {
  REVIEW_EMPTY_COPY,
  REVIEW_FILTERS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_TONES,
  reviewSize,
  reviewStateSentence,
} from '../../src/services/workflow-review-display';

describe('review display', () => {
  it('names every state in the words of the dashboard', () => {
    expect(REVIEW_STATUS_LABELS).toEqual({
      pending: 'Waiting',
      approved: 'Released',
      rejected: 'Kept back',
      expired: 'Expired',
    });
  });

  it('offers every state as a filter, the waiting ones first', () => {
    expect(REVIEW_FILTERS[0]).toBe('pending');
    expect([...REVIEW_FILTERS].sort()).toEqual([...WORKFLOW_REVIEW_STATUSES].sort());
    expect(REVIEW_EMPTY_COPY.pending).toBe('No answer is waiting for a review.');
    expect(Object.keys(REVIEW_EMPTY_COPY).sort()).toEqual([...WORKFLOW_REVIEW_STATUSES].sort());
    expect(Object.keys(REVIEW_STATUS_TONES).sort()).toEqual([...WORKFLOW_REVIEW_STATUSES].sort());
  });

  it('says where a held answer stands, and what became of it', () => {
    const decided_at = '2026-12-30T16:57:51.770Z';
    expect(reviewStateSentence({ status: 'pending', decided_at: null })).toBe(
      'Waiting for a person to release it or keep it back.',
    );
    expect(reviewStateSentence({ status: 'approved', decided_at })).toBe(
      `Released on time(${decided_at}). The caller can read the answer.`,
    );
    expect(reviewStateSentence({ status: 'rejected', decided_at })).toBe(
      `Kept back on time(${decided_at}). The answer was deleted.`,
    );
    expect(reviewStateSentence({ status: 'rejected', decided_at: null })).toBe(
      'Kept back. The answer was deleted.',
    );
    expect(reviewStateSentence({ status: 'expired', decided_at: null })).toBe(
      'Nobody decided in 7 days. The answer was deleted.',
    );
  });

  it('gives the size of an answer in characters', () => {
    expect(reviewSize(1)).toBe('1 character');
    expect(reviewSize(0)).toBe('0 characters');
    expect(reviewSize(1204)).toBe('1,204 characters');
  });
});
