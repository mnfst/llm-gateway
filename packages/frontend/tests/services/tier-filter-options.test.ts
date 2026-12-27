import { describe, it, expect } from 'vitest';
import {
  RETIRED_TIER_DESCRIPTION,
  builtInTierOptions,
  isRetiredTier,
} from '../../src/services/tier-filter-options';

const values = (opts: Array<{ value: string }>) => opts.map((o) => o.value);

describe('builtInTierOptions', () => {
  it('offers only the tiers the requests carry, current ones first', () => {
    const { current, retired } = builtInTierOptions(['playground', 'default'], '');
    expect(values(current)).toEqual(['default', 'playground']);
    expect(current.map((o) => o.label)).toEqual(['Default', 'Playground']);
    expect(retired).toEqual([]);
  });

  it('keeps the complexity tiers of old requests, marked as retired, in routing order', () => {
    const { current, retired } = builtInTierOptions(['reasoning', 'default', 'simple'], '');
    expect(values(current)).toEqual(['default']);
    expect(values(retired)).toEqual(['simple', 'reasoning']);
    expect(retired.every((o) => o.description === RETIRED_TIER_DESCRIPTION)).toBe(true);
    expect(current[0]!.description).toBeUndefined();
  });

  it('lists an unknown tier by its capitalized value among the current ones', () => {
    const { current } = builtInTierOptions(['default', 'fanciful'], '');
    expect(current.map((o) => o.label)).toEqual(['Default', 'Fanciful']);
  });

  it('offers every built-in tier while the options load or when the server reports none', () => {
    const { current, retired } = builtInTierOptions(undefined, '');
    expect(values(current)).toEqual(['default', 'direct', 'playground']);
    expect(values(retired)).toEqual(['simple', 'standard', 'complex', 'reasoning']);
  });

  it('keeps a tier picked from the URL even when the range no longer holds it', () => {
    expect(values(builtInTierOptions([], 'complex').retired)).toEqual(['complex']);
    expect(values(builtInTierOptions([], 'direct').current)).toEqual(['direct']);
  });

  it('does not turn a custom or task-specific filter value into a built-in tier', () => {
    const { current, retired } = builtInTierOptions([], 'header:abc');
    expect(current).toEqual([]);
    expect(retired).toEqual([]);
  });
});

describe('isRetiredTier', () => {
  it('is true only for the complexity tiers', () => {
    expect(['simple', 'standard', 'complex', 'reasoning'].every(isRetiredTier)).toBe(true);
    expect(isRetiredTier('default')).toBe(false);
    expect(isRetiredTier('direct')).toBe(false);
    expect(isRetiredTier(null)).toBe(false);
    expect(isRetiredTier(undefined)).toBe(false);
  });
});
