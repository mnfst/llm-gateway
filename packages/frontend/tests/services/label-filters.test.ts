import { describe, it, expect } from 'vitest';
import {
  NO_LABEL_COLOR,
  NO_LABEL_DISPLAY,
  labelFilterParams,
  labelFilterSearchPatch,
  labelFiltersKey,
  labelSeriesDisplayName,
  readLabelFilterState,
  clearLabelFiltersPatch,
} from '../../src/services/label-filters';

const pairs = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`label.name${i}`, `value${i}`]));

describe('label-filters', () => {
  it('turns label filters into label.<name> query params', () => {
    expect(labelFilterParams({ project: 'website', team: 'growth' })).toEqual({
      'label.project': 'website',
      'label.team': 'growth',
    });
    expect(labelFilterParams(undefined)).toEqual({});
    expect(labelFilterParams(null)).toEqual({});
  });

  it('reads the label filters of a URL and ignores every other parameter', () => {
    expect(
      readLabelFilterState({
        range: '7d',
        'label.project': 'website',
        'label.team': 'a,b=c',
        'label.missing': undefined,
      }),
    ).toEqual({ labelFilters: { project: 'website', team: 'a,b=c' }, error: null });
    expect(readLabelFilterState({ range: '7d' })).toEqual({ labelFilters: {}, error: null });
    expect(readLabelFilterState(pairs(20)).error).toBeNull();
  });

  it.each([
    ['an uppercase name', { 'label.Team': 'x' }, /uppercase/],
    ['an empty name', { 'label.': 'x' }, /./],
    ['an empty value', { 'label.team': '' }, /team/],
    ['a name sent twice', { 'label.team': ['a', 'b'] }, /"team" must be a string/],
    ['21 pairs', pairs(21), /at most 20 labels, and this one holds 21/],
  ])('refuses %s with the shared validator sentence (LEAD-D15)', (_case, params, sentence) => {
    const state = readLabelFilterState(params);
    expect(state.labelFilters).toEqual({});
    expect(state.error).toMatch(sentence);
  });

  it('clears every label parameter, valid or not, and nothing else', () => {
    expect(
      clearLabelFiltersPatch({ range: '7d', 'label.Team': 'x', 'label.': 'y', model: 'gpt' }),
    ).toEqual({ 'label.Team': undefined, 'label.': undefined });
  });

  it('builds the search-param patch that replaces one filter set by another', () => {
    expect(
      labelFilterSearchPatch({ project: 'website', team: 'growth' }, { team: 'data' }),
    ).toEqual({ 'label.project': undefined, 'label.team': 'data' });
    expect(labelFilterSearchPatch({}, {})).toEqual({});
  });

  it('gives the same key whatever the order of the filters', () => {
    expect(labelFiltersKey({ team: 'growth', project: 'website' })).toBe(
      labelFiltersKey({ project: 'website', team: 'growth' }),
    );
    expect(labelFiltersKey({})).toBe('');
  });

  it('names the no-label series "no label" and leaves real values alone', () => {
    expect(labelSeriesDisplayName('__none__')).toBe(NO_LABEL_DISPLAY);
    expect(labelSeriesDisplayName('website')).toBe('website');
    expect(NO_LABEL_COLOR).toMatch(/^#/);
  });
});
