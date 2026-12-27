/**
 * The largest threshold a limit takes, in tokens or in dollars. The columns
 * are numeric(20,6), so a usage below 10^14 (100 times the largest
 * threshold) still fits in a log row.
 */
export const MAX_LIMIT_THRESHOLD = 1_000_000_000_000;

/** The refusals of a limit threshold, in the words the dashboard and the API both use. */
export const LIMIT_THRESHOLD_MESSAGES = {
  tooHigh: 'A limit is at most 1,000,000,000,000.',
  tokensBelowOne: 'A token limit is at least 1 token.',
  tokensNotWhole: 'A token limit is a whole number of tokens.',
  costBelowCent: 'A cost limit is at least $0.01.',
} as const;

/**
 * Why a threshold cannot be stored for a metric, or null when it can: a token
 * limit is a whole number of at least 1, a cost limit at least $0.01, and
 * neither exceeds MAX_LIMIT_THRESHOLD.
 */
export function limitThresholdProblem(metric: 'tokens' | 'cost', threshold: number): string | null {
  if (!Number.isFinite(threshold) || threshold > MAX_LIMIT_THRESHOLD) {
    return LIMIT_THRESHOLD_MESSAGES.tooHigh;
  }
  if (metric === 'cost') {
    return threshold < 0.01 ? LIMIT_THRESHOLD_MESSAGES.costBelowCent : null;
  }
  if (threshold < 1) return LIMIT_THRESHOLD_MESSAGES.tokensBelowOne;
  if (!Number.isInteger(threshold)) return LIMIT_THRESHOLD_MESSAGES.tokensNotWhole;
  return null;
}
