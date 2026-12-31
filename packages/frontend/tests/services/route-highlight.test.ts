import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  highlightNames,
  isHighlighted,
  routingHref,
  startHighlight,
} from '../../src/services/route-highlight';

describe('route highlight', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('links to the routing of a key, with the cards that hold the model', () => {
    expect(routingHref('my key', [])).toBe('/keys/my%20key/routing');
    expect(
      routingHref('k', [
        { where_name: 'default' },
        { where_name: 'default' },
        { where_name: 'a b' },
      ]),
    ).toBe('/keys/k/routing?highlight=default,a%20b');
  });

  it('reads the names of a highlight parameter', () => {
    expect(highlightNames(undefined)).toEqual([]);
    expect(highlightNames('default,vip')).toEqual(['default', 'vip']);
    expect(highlightNames(['default', 'vip,'])).toEqual(['default', 'vip']);
  });

  it('points at cards for three seconds, and starts again when asked again', () => {
    startHighlight(['default']);
    expect(isHighlighted('default')).toBe(true);
    expect(isHighlighted('vip')).toBe(false);
    vi.advanceTimersByTime(2000);
    startHighlight(['vip']);
    vi.advanceTimersByTime(2000);
    expect(isHighlighted('vip')).toBe(true);
    expect(isHighlighted('default')).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(isHighlighted('vip')).toBe(false);
  });
});
