import { describe, it, expect } from 'vitest';
import {
  NO_LABEL_COLOR,
  NO_LABEL_DISPLAY,
  labelFilterParams,
  labelFilterSearchPatch,
  labelFiltersKey,
  labelSeriesDisplayName,
  readLabelFilters,
} from '../../src/services/label-filters';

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
      readLabelFilters({
        range: '7d',
        'label.project': 'website',
        'label.team': ['growth', 'data'],
        'label.': 'x',
        'label.empty': '',
        'label.missing': undefined,
      }),
    ).toEqual({ project: 'website', team: 'growth' });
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
