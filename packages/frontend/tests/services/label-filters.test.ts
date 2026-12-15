import { describe, it, expect } from 'vitest';
import {
  NO_LABEL_COLOR,
  NO_LABEL_DISPLAY,
  labelFilterParams,
  labelFilterSearchPatch,
  labelFiltersKey,
  labelPagePath,
  labelRequestsHref,
  labelSeriesDisplayName,
  readLabelFilterState,
  clearLabelFiltersPatch,
  readLabelPagePair,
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

  describe('the label page URL', () => {
    const awkward = [
      'website',
      'a,b',
      'with space',
      'path/to/x',
      '100%',
      'équipe-日本',
      'a=b',
      'a+b',
      '?#&',
    ];

    it('percent-encodes both parts of /labels/<name>/<value>', () => {
      expect(labelPagePath('project', 'website')).toBe('/labels/project/website');
      expect(labelPagePath('odd', 'a,b c/d 100%')).toBe('/labels/odd/a%2Cb%20c%2Fd%20100%25');
    });

    it.each(awkward)('round-trips %s through the path', (value) => {
      const [, , rawName, rawValue, ...rest] = labelPagePath('odd', value).split('/');
      expect(rest).toEqual([]);
      expect(readLabelPagePair(rawName!, rawValue!)).toEqual({ name: 'odd', value });
    });

    it.each(awkward)('round-trips %s through the Requests filter URL', (value) => {
      const href = labelRequestsHref('odd', value);
      expect(href.startsWith('/messages?')).toBe(true);
      const search = new URLSearchParams(href.slice('/messages?'.length));
      expect(readLabelFilterState(Object.fromEntries(search))).toEqual({
        labelFilters: { odd: value },
        error: null,
      });
    });

    it('sends a value of "." or ".." to the Requests log: no path can hold it', () => {
      expect(labelPagePath('odd', '.')).toBe('/messages?label.odd=.');
      expect(labelPagePath('odd', '..')).toBe('/messages?label.odd=..');
      expect(labelPagePath('odd', '...')).toBe('/labels/odd/...');
    });

    it('reads no pair from a segment that is not valid percent-encoding', () => {
      expect(readLabelPagePair('project', '%E0%A4%A')).toBeNull();
    });
  });
});
