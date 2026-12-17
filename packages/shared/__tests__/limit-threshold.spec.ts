import {
  LIMIT_THRESHOLD_MESSAGES,
  MAX_LIMIT_THRESHOLD,
  limitThresholdProblem,
} from '../src/limit-threshold';
import * as shared from '../src';

describe('limitThresholdProblem', () => {
  it('accepts whole token counts and cent amounts up to the maximum', () => {
    expect(limitThresholdProblem('tokens', 1)).toBeNull();
    expect(limitThresholdProblem('tokens', 1_000_000_000)).toBeNull();
    expect(limitThresholdProblem('tokens', MAX_LIMIT_THRESHOLD)).toBeNull();
    expect(limitThresholdProblem('cost', 0.01)).toBeNull();
    expect(limitThresholdProblem('cost', 0.5)).toBeNull();
    expect(limitThresholdProblem('cost', MAX_LIMIT_THRESHOLD)).toBeNull();
  });

  it('refuses a threshold above the maximum, or not a finite number', () => {
    expect(limitThresholdProblem('tokens', MAX_LIMIT_THRESHOLD + 1)).toBe(
      LIMIT_THRESHOLD_MESSAGES.tooHigh,
    );
    expect(limitThresholdProblem('cost', MAX_LIMIT_THRESHOLD + 1)).toBe(
      LIMIT_THRESHOLD_MESSAGES.tooHigh,
    );
    expect(limitThresholdProblem('cost', Number.NaN)).toBe(LIMIT_THRESHOLD_MESSAGES.tooHigh);
    expect(limitThresholdProblem('tokens', Infinity)).toBe(LIMIT_THRESHOLD_MESSAGES.tooHigh);
  });

  it('refuses a token limit under 1 or with a fraction', () => {
    expect(limitThresholdProblem('tokens', 0.5)).toBe('A token limit is at least 1 token.');
    expect(limitThresholdProblem('tokens', 1500.5)).toBe(
      'A token limit is a whole number of tokens.',
    );
  });

  it('refuses a cost limit under one cent', () => {
    expect(limitThresholdProblem('cost', 0.001)).toBe('A cost limit is at least $0.01.');
  });

  it('is exported from the package index', () => {
    expect(shared.MAX_LIMIT_THRESHOLD).toBe(1_000_000_000_000);
    expect(shared.limitThresholdProblem).toBe(limitThresholdProblem);
    expect(shared.LIMIT_THRESHOLD_MESSAGES).toBe(LIMIT_THRESHOLD_MESSAGES);
  });
});
