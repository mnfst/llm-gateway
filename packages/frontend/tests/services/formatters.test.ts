import { describe, it, expect } from 'vitest';
import {
  attemptCost,
  formatNumber,
  formatCost,
  formatPerRequestCost,
  costLabel,
  costTitle,
  formatTrend,
  formatErrorOrigin,
  formatErrorClass,
  formatTime,
  formatDuration,
  formatTimeAgo,
} from '../../src/services/formatters';

describe('formatNumber', () => {
  it('formats millions', () => {
    expect(formatNumber(1_200_000)).toBe('1.2M');
    expect(formatNumber(5_000_000)).toBe('5M');
  });
  it('formats thousands', () => {
    expect(formatNumber(1_500)).toBe('1.5k');
    expect(formatNumber(304_300)).toBe('304.3k');
  });
  it('returns plain number below 1000', () => {
    expect(formatNumber(42)).toBe('42');
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(0)).toBe('0');
  });
  it("drops the '.0' left when a value rounds to a whole number", () => {
    expect(formatNumber(1_001)).toBe('1k');
    expect(formatNumber(20_040)).toBe('20k');
    expect(formatNumber(1_999_999)).toBe('2M');
  });
  it('moves to M when thousands round up to 1000k', () => {
    expect(formatNumber(999_949)).toBe('999.9k');
    expect(formatNumber(999_950)).toBe('1M');
    expect(formatNumber(999_999)).toBe('1M');
  });
});

describe('formatCost', () => {
  it('formats with dollar sign and 2 decimals', () => {
    expect(formatCost(6.18)).toBe('$6.18');
    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(17.5)).toBe('$17.50');
  });
  it('returns null for negative costs (invalid pricing)', () => {
    expect(formatCost(-1527)).toBeNull();
    expect(formatCost(-0.01)).toBeNull();
    expect(formatCost(-9909)).toBeNull();
  });
  it('returns null for non-finite input instead of "$NaN"', () => {
    expect(formatCost(NaN)).toBeNull();
    expect(formatCost(undefined as unknown as number)).toBeNull();
    expect(formatCost(null as unknown as number)).toBe('$0.00');
    expect(formatCost(Infinity)).toBeNull();
  });
  it("returns '< $0.01' for sub-cent positive costs", () => {
    expect(formatCost(0.002836)).toBe('< $0.01');
    expect(formatCost(0.009)).toBe('< $0.01');
    expect(formatCost(0.001)).toBe('< $0.01');
  });
  it('formats costs at or above one cent normally', () => {
    expect(formatCost(0.01)).toBe('$0.01');
    expect(formatCost(0.05)).toBe('$0.05');
  });
});

describe('costLabel and costTitle', () => {
  it('never puts dollars on a subscription or a local model', () => {
    expect(costLabel(3, 'subscription')).toBe('Included');
    expect(costTitle(3, 'subscription')).toBe('Included in subscription');
    expect(costLabel(0, 'local')).toBe('Local');
    expect(costTitle(null, 'local')).toBe('Runs on your own server');
  });

  it('shows a known amount, and an unknown one as unknown', () => {
    expect(costLabel(1.5, 'api_key')).toBe('$1.50');
    expect(costTitle(1.5)).toBeUndefined();
    expect(costTitle(0.00123)).toBe('$0.001230');
    expect(costLabel(0)).toBe('$0.00');
    expect(costTitle(0)).toBeUndefined();
    expect(costLabel(null)).toBe('\u2014');
    expect(costLabel(-1)).toBe('\u2014');
    expect(costTitle(null)).toBe('Cost unknown');
  });
});

describe('attemptCost', () => {
  it('shows the amount in full, the quota of a plan, or why there is none', () => {
    expect(attemptCost(0.0012, 'api_key')).toBe('$0.0012');
    expect(attemptCost(0.05, 'subscription')).toBe('Included ($0.0500 quota/req)');
    expect(attemptCost(null, 'subscription')).toBe('Included');
    expect(attemptCost(0, 'local')).toBe('Local');
    expect(attemptCost(null, 'api_key')).toBe('\u2014');
    expect(attemptCost(-1)).toBe('\u2014');
  });
});

describe('formatPerRequestCost', () => {
  it('formats a per-request cost with 4 decimals', () => {
    expect(formatPerRequestCost(0.013636)).toBe('Included ($0.0136 quota/req)');
    expect(formatPerRequestCost(0.05)).toBe('Included ($0.0500 quota/req)');
  });
  it('returns a floor label for tiny positive costs', () => {
    expect(formatPerRequestCost(0.00001)).toBe('Included (< $0.0001 quota/req)');
  });
  it('returns null for missing, zero, negative, or non-finite values', () => {
    expect(formatPerRequestCost(null)).toBeNull();
    expect(formatPerRequestCost(undefined)).toBeNull();
    expect(formatPerRequestCost(0)).toBeNull();
    expect(formatPerRequestCost(-1)).toBeNull();
    expect(formatPerRequestCost(Number.NaN)).toBeNull();
  });
});

describe('formatTrend', () => {
  it('adds + for positive', () => {
    expect(formatTrend(18.4)).toBe('+18%');
  });
  it('shows - for negative', () => {
    expect(formatTrend(-7.2)).toBe('-7%');
  });
  it('adds + for zero', () => {
    expect(formatTrend(0)).toBe('+0%');
  });
});

describe('formatErrorOrigin', () => {
  it('labels Manifest-side origins distinctly from provider/transport', () => {
    expect(formatErrorOrigin('provider')).toBe('Provider');
    expect(formatErrorOrigin('transport')).toBe('Transport');
    expect(formatErrorOrigin('config')).toBe('Manifest · Setup');
    expect(formatErrorOrigin('policy')).toBe('Manifest · Limit');
    expect(formatErrorOrigin('internal')).toBe('Manifest · Internal');
    expect(formatErrorOrigin('request')).toBe('Manifest · Bad request');
  });
  it('returns null for a missing origin', () => {
    expect(formatErrorOrigin(null)).toBeNull();
    expect(formatErrorOrigin(undefined)).toBeNull();
  });
  it('passes an unknown origin through unchanged', () => {
    expect(formatErrorOrigin('mystery')).toBe('mystery');
  });
});

describe('formatErrorClass', () => {
  it('labels known classes', () => {
    expect(formatErrorClass('rate_limit')).toBe('Rate limit');
    expect(formatErrorClass('billing')).toBe('Billing');
    expect(formatErrorClass('no_provider_key')).toBe('Missing API key');
    expect(formatErrorClass('subscription_credentials_unusable')).toBe('Subscription credentials');
    expect(formatErrorClass('limit_exceeded')).toBe('Limit exceeded');
    expect(formatErrorClass('plan_request_limit_exceeded')).toBe('Plan request limit');
    expect(formatErrorClass('server_error')).toBe('Server error');
  });
  it('returns null for a missing class', () => {
    expect(formatErrorClass(null)).toBeNull();
    expect(formatErrorClass(undefined)).toBeNull();
  });
  it('humanizes an unknown class by de-snaking it', () => {
    expect(formatErrorClass('some_new_thing')).toBe('some new thing');
  });
});

describe('formatTime', () => {
  it('formats a UTC timestamp with date and time', () => {
    const result = formatTime('2024-01-15T09:22:41Z');
    expect(result).toMatch(/\w+ \d+, \d{2}:\d{2}:\d{2}/);
  });
  it('handles space-separated timestamp', () => {
    const result = formatTime('2024-01-15 09:22:41');
    expect(result).toMatch(/\w+ \d+, \d{2}:\d{2}:\d{2}/);
  });
  it('renders an em dash for an unparseable timestamp', () => {
    // The agents endpoint can fall back to Date.toString() output for
    // never-active keys; formatTime must not render "Invalid Date".
    expect(formatTime('Mon Sep 01 2026 14:03:12 GMT+0200 (Central European Summer Time)')).toBe(
      '—',
    );
    expect(formatTime('')).toBe('—');
    expect(formatTime('not-a-date')).toBe('—');
  });
});

describe('formatDuration', () => {
  it('formats sub-second durations in milliseconds', () => {
    expect(formatDuration(0)).toBe('0ms');
    expect(formatDuration(423)).toBe('423ms');
    expect(formatDuration(999)).toBe('999ms');
  });
  it('formats durations at or above one second', () => {
    expect(formatDuration(1000)).toBe('1.0s');
    expect(formatDuration(1200)).toBe('1.2s');
    expect(formatDuration(5500)).toBe('5.5s');
  });
});

describe('formatTimeAgo', () => {
  it('returns null for null/undefined/empty input', () => {
    expect(formatTimeAgo(null)).toBeNull();
    expect(formatTimeAgo(undefined)).toBeNull();
    expect(formatTimeAgo('')).toBeNull();
  });
  it('returns null for future timestamps (clock skew)', () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(formatTimeAgo(future)).toBeNull();
  });
  it('returns null for unparseable timestamps', () => {
    expect(formatTimeAgo('not-a-date')).toBeNull();
  });
  it('returns "Just now" for timestamps under 45 seconds', () => {
    const ts = new Date(Date.now() - 5_000).toISOString();
    expect(formatTimeAgo(ts)).toBe('Just now');
  });
  it('returns minutes for under-an-hour timestamps', () => {
    const ts = new Date(Date.now() - 5 * 60_000).toISOString();
    expect(formatTimeAgo(ts)).toBe('5m ago');
  });
  it('returns hours for under-a-day timestamps', () => {
    const ts = new Date(Date.now() - 3 * 3_600_000).toISOString();
    expect(formatTimeAgo(ts)).toBe('3h ago');
  });
  it('returns "Yesterday" for timestamps a day old', () => {
    const ts = new Date(Date.now() - 25 * 3_600_000).toISOString();
    expect(formatTimeAgo(ts)).toBe('Yesterday');
  });
  it('returns days ago for timestamps within the last week', () => {
    const ts = new Date(Date.now() - 4 * 86_400_000).toISOString();
    expect(formatTimeAgo(ts)).toBe('4d ago');
  });
  it('falls back to a localized date for older timestamps', () => {
    const ts = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const result = formatTimeAgo(ts);
    expect(result).toMatch(/\w+ \d+/);
  });
  it('accepts the legacy `2026-01-01 12:00:00` (no T, no Z) shape', () => {
    const ts = new Date(Date.now() - 2 * 60_000)
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d+Z$/, '');
    expect(formatTimeAgo(ts)).toBe('2m ago');
  });
});
