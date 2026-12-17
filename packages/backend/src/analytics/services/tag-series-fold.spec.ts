import { MAX_TAG_SERIES, NO_TAG_SERIES_KEY, OTHER_TAG_SERIES_KEY } from 'manifest-shared';
import {
  foldTagGroup,
  foldTagGroupUsage,
  foldTagSeries,
  type SeriesPivot,
} from './tag-series-fold';

/** A pivot with one value series per total, `v:s<i>`, over two daily buckets. */
function pivotOf(totals: number[], none?: number): SeriesPivot {
  const keys = totals.map((_, i) => `v:s${String(i).padStart(2, '0')}`);
  const row = (bucket: string, share: number) => {
    const out: Record<string, number | string> = { date: bucket };
    keys.forEach((key, i) => (out[key] = totals[i]! * share));
    if (none !== undefined) out[NO_TAG_SERIES_KEY] = none * share;
    return out;
  };
  return {
    agents: none === undefined ? keys : [NO_TAG_SERIES_KEY, ...keys],
    timeseries: [row('2026-12-10', 0.25), row('2026-12-11', 0.75)],
  };
}

const sum = (pivot: SeriesPivot, key: string) =>
  pivot.timeseries.reduce((total, row) => total + Number(row[key] ?? 0), 0);

describe('foldTagSeries', () => {
  it('returns fewer than 20 value series as they are', () => {
    const pivot = pivotOf([5, 3, 1], 9);
    expect(foldTagSeries(pivot)).toBe(pivot);
  });

  it('returns exactly 20 value series as they are, __none__ not counted', () => {
    const pivot = pivotOf(
      Array.from({ length: MAX_TAG_SERIES }, (_, i) => i + 1),
      100,
    );
    expect(foldTagSeries(pivot)).toBe(pivot);
  });

  it('keeps the 20 largest, always keeps __none__, and sums the rest per bucket', () => {
    const totals = Array.from({ length: 25 }, (_, i) => (i + 1) * 4);
    const folded = foldTagSeries(pivotOf(totals, 2));
    expect(folded.agents).toHaveLength(MAX_TAG_SERIES + 2);
    expect(folded.agents[0]).toBe(NO_TAG_SERIES_KEY);
    expect(folded.agents.at(-1)).toBe(OTHER_TAG_SERIES_KEY);
    // The five smallest (4, 8, 12, 16, 20) are folded.
    expect(folded.agents).not.toContain('v:s00');
    expect(folded.agents).not.toContain('v:s04');
    expect(folded.agents).toContain('v:s05');
    expect(folded.timeseries[0]).toMatchObject({
      date: '2026-12-10',
      [OTHER_TAG_SERIES_KEY]: 15,
      [NO_TAG_SERIES_KEY]: 0.5,
    });
    expect(folded.timeseries[0]).not.toHaveProperty('v:s00');
    expect(sum(folded, OTHER_TAG_SERIES_KEY)).toBe(60);
    // Nothing is lost.
    const total = folded.agents.reduce((acc, key) => acc + sum(folded, key), 0);
    expect(total).toBe(totals.reduce((a, b) => a + b, 0) + 2);
  });

  it('breaks ties by key, so the same series stay from one call to the next', () => {
    const folded = foldTagSeries(pivotOf([1, 1, 1, 1]), 2);
    expect(folded.agents).toEqual(['v:s00', 'v:s01', OTHER_TAG_SERIES_KEY]);
    expect(sum(folded, OTHER_TAG_SERIES_KEY)).toBe(2);
  });

  it('counts a missing cell as zero', () => {
    const pivot: SeriesPivot = {
      agents: ['v:a', 'v:b', 'v:c'],
      timeseries: [{ date: 'd1', 'v:a': 3, 'v:b': 2 }],
    };
    expect(foldTagSeries(pivot, 1)).toEqual({
      agents: ['v:a', OTHER_TAG_SERIES_KEY],
      timeseries: [{ date: 'd1', 'v:a': 3, [OTHER_TAG_SERIES_KEY]: 2 }],
    });
  });
});

describe('foldTagGroup and foldTagGroupUsage', () => {
  const wide = () => pivotOf(Array.from({ length: 30 }, (_, i) => i + 1));

  it('fold a tag group-by only, never keys or platforms', () => {
    const pivot = wide();
    expect(foldTagGroup(pivot, undefined)).toBe(pivot);
    expect(foldTagGroup(pivot, '@platform')).toBe(pivot);
    expect(foldTagGroup(pivot, 'user').agents).toHaveLength(MAX_TAG_SERIES + 1);
  });

  it('fold each metric of a usage chart by its own totals', () => {
    const usage = { tokenUsage: wide(), messageUsage: pivotOf([1, 2]), costUsage: wide() };
    expect(foldTagGroupUsage(usage, undefined)).toBe(usage);
    const folded = foldTagGroupUsage(usage, 'user');
    expect(folded.tokenUsage.agents).toContain(OTHER_TAG_SERIES_KEY);
    expect(folded.messageUsage).toBe(usage.messageUsage);
    expect(folded.costUsage.agents).toHaveLength(MAX_TAG_SERIES + 1);
  });
});
