import { describe, it, expect } from 'vitest';
import {
  NO_TAG_COLOR,
  NO_TAG_DISPLAY,
  tagFilterParams,
  tagFilterSearchPatch,
  tagFiltersKey,
  tagPagePath,
  tagRequestsHref,
  isTagSeriesKey,
  tagSeriesDisplayName,
  readTagFilterState,
  clearTagFiltersPatch,
  readTagPagePair,
  tagFilterQuery,
  platformSeriesDisplayName,
  NO_PLATFORM_DISPLAY,
  OTHER_TAG_COLOR,
  OTHER_TAG_DISPLAY,
  neutralSeriesColors,
} from '../../src/services/tag-filters';

const pairs = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`tag.name${i}`, `value${i}`]));

describe('tag-filters', () => {
  it('turns tag filters into tag.<name> query params', () => {
    expect(tagFilterParams({ project: 'website', team: 'growth' })).toEqual({
      'tag.project': 'website',
      'tag.team': 'growth',
    });
    expect(tagFilterParams({ project: ['website', 'docs'] })).toEqual({
      'tag.project': ['website', 'docs'],
    });
    expect(tagFilterParams({ '@platform': ['codex', 'openclaw'] })).toEqual({
      platform: ['codex', 'openclaw'],
    });
    expect(tagFilterParams(undefined)).toEqual({});
    expect(tagFilterParams(null)).toEqual({});
  });

  it('refuses a reserved name like __proto__ with the validator sentence', () => {
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      const state = readTagFilterState({ [`tag.${name}`]: 'x' });
      expect(state.error).toBe(`The tag name "${name}" is reserved.`);
      expect(state.tagFilters).toEqual({});
    }
    // A valid map comes back as a plain object.
    const valid = readTagFilterState({ 'tag.project': 'website' }).tagFilters;
    expect(Object.getPrototypeOf(valid)).toBe(Object.prototype);
  });

  it('reads the tag filters of a URL and ignores every other parameter', () => {
    expect(
      readTagFilterState({
        range: '7d',
        'tag.project': 'website',
        'tag.team': 'a b/c',
        'tag.missing': undefined,
      }),
    ).toEqual({ tagFilters: { project: 'website', team: 'a b/c' }, error: null });
    expect(readTagFilterState({ platform: ['codex', 'openclaw'], 'tag.team': 'x' })).toEqual({
      tagFilters: { '@platform': ['codex', 'openclaw'], team: 'x' },
      error: null,
    });
    expect(readTagFilterState({ 'tag.team': ['growth', 'data'] })).toEqual({
      tagFilters: { team: ['growth', 'data'] },
      error: null,
    });
    expect(readTagFilterState({ range: '7d' })).toEqual({ tagFilters: {}, error: null });
    expect(readTagFilterState(pairs(20)).error).toBeNull();
  });

  it.each([
    ['an uppercase name', { 'tag.Team': 'x' }, /uppercase/],
    ['an empty name', { 'tag.': 'x' }, /./],
    ['an empty value', { 'tag.team': '' }, /team/],
    ['a value listed twice', { 'tag.team': ['a', 'a'] }, /same value twice/],
    ['21 pairs', pairs(21), /at most 20 tags, and this one holds 21/],
    ['a value with a comma', { 'tag.team': 'a,b' }, /comma/],
    ['a value with an equals sign', { 'tag.team': 'a=b' }, /equals sign/],
    ['an unknown platform', { platform: 'nope' }, /Unknown platform: nope/],
  ])('refuses %s with the shared validator sentence (LEAD-D15)', (_case, params, sentence) => {
    const state = readTagFilterState(params);
    expect(state.tagFilters).toEqual({});
    expect(state.error).toMatch(sentence);
  });

  it('clears every tag parameter, valid or not, and nothing else', () => {
    expect(
      clearTagFiltersPatch({
        range: '7d',
        'tag.Team': 'x',
        'tag.': 'y',
        platform: 'codex',
        model: 'gpt',
      }),
    ).toEqual({ 'tag.Team': undefined, 'tag.': undefined, platform: undefined });
  });

  it('builds the search-param patch that replaces one filter set by another', () => {
    expect(tagFilterSearchPatch({ project: 'website', team: 'growth' }, { team: 'data' })).toEqual({
      'tag.project': undefined,
      'tag.team': 'data',
    });
    expect(tagFilterSearchPatch({ team: 'growth' }, { team: ['growth', 'data'] })).toEqual({
      'tag.team': ['growth', 'data'],
    });
    expect(tagFilterSearchPatch({ '@platform': 'codex' }, { '@platform': 'hermes' })).toEqual({
      platform: 'hermes',
    });
    expect(tagFilterSearchPatch({ '@platform': 'codex' }, {})).toEqual({ platform: undefined });
    expect(tagFilterSearchPatch({}, {})).toEqual({});
  });

  it('turns the filters into a query-string suffix for a Requests link', () => {
    expect(tagFilterQuery({})).toBe('');
    expect(tagFilterQuery({ project: 'website' })).toBe('&tag.project=website');
    expect(tagFilterQuery({ project: ['a', 'b c'], '@platform': 'codex' })).toBe(
      '&tag.project=a&tag.project=b+c&platform=codex',
    );
  });

  it('names a platform series by the platform, and the keys without one "no platform"', () => {
    expect(platformSeriesDisplayName('__none__')).toBe(NO_PLATFORM_DISPLAY);
    expect(NO_PLATFORM_DISPLAY).toBe('no platform');
    expect(platformSeriesDisplayName('v:openclaw')).toBe('OpenClaw');
    expect(platformSeriesDisplayName('v:not-a-platform')).toBe('not-a-platform');
    expect(platformSeriesDisplayName('v:toString')).toBe('toString');
    expect(platformSeriesDisplayName('openai')).toBe('openai');
  });

  it('gives the same key whatever the order of the filters', () => {
    expect(tagFiltersKey({ team: 'growth', project: 'website' })).toBe(
      tagFiltersKey({ project: 'website', team: 'growth' }),
    );
    expect(tagFiltersKey({ team: ['b', 'a'] })).toBe('team=a&team=b');
    expect(tagFiltersKey({})).toBe('');
  });

  it('names the no-tag series "no tag" and leaves real values alone', () => {
    expect(tagSeriesDisplayName('__none__')).toBe(NO_TAG_DISPLAY);
    expect(tagSeriesDisplayName('v:website')).toBe('website');
    expect(tagSeriesDisplayName('v:__none__')).toBe('__none__');
    expect(NO_TAG_COLOR).toMatch(/^#/);
  });

  it('quotes a value that would collide with a bucket column or with "no tag"', () => {
    expect(tagSeriesDisplayName('v:hour')).toBe('"hour"');
    expect(tagSeriesDisplayName('v:date')).toBe('"date"');
    expect(tagSeriesDisplayName(`v:${NO_TAG_DISPLAY}`)).toBe(`"${NO_TAG_DISPLAY}"`);
  });

  it('names the values beyond the top 20 "Other", and quotes a value named "Other"', () => {
    expect(tagSeriesDisplayName('__other__')).toBe(OTHER_TAG_DISPLAY);
    expect(OTHER_TAG_DISPLAY).toBe('Other');
    expect(tagSeriesDisplayName('v:Other')).toBe('"Other"');
    // A value that starts with a quote is quoted too, so `"Other"` stays apart.
    expect(tagSeriesDisplayName('v:"Other"')).toBe('""Other""');
    expect(tagSeriesDisplayName('v:"x')).toBe('""x"');
    expect(tagSeriesDisplayName('v:a"b')).toBe('a"b');
    expect(isTagSeriesKey('__other__')).toBe(true);
  });

  it('gives "no tag" and "Other" neutral colours, and no "Other" to a platform group', () => {
    expect(neutralSeriesColors(false)).toEqual({
      [NO_TAG_DISPLAY]: NO_TAG_COLOR,
      [OTHER_TAG_DISPLAY]: OTHER_TAG_COLOR,
    });
    expect(OTHER_TAG_COLOR).not.toBe(NO_TAG_COLOR);
    expect(neutralSeriesColors(true)).toEqual({ [NO_PLATFORM_DISPLAY]: NO_TAG_COLOR });
  });

  it('leaves a key that is not a tag series as it is', () => {
    expect(tagSeriesDisplayName('openai')).toBe('openai');
  });

  it('tells tag series keys apart', () => {
    expect(isTagSeriesKey('__none__')).toBe(true);
    expect(isTagSeriesKey('v:growth')).toBe(true);
    expect(isTagSeriesKey('demo-agent')).toBe(false);
  });

  describe('the tag page URL', () => {
    const awkward = ['website', 'with space', 'path/to/x', '100%', 'équipe-日本', 'a+b', '?#&'];

    it('percent-encodes both parts of /tags/<name>/<value>', () => {
      expect(tagPagePath('project', 'website')).toBe('/tags/project/website');
      expect(tagPagePath('odd', 'a,b c/d 100%')).toBe('/tags/odd/a%2Cb%20c%2Fd%20100%25');
    });

    // A comma or "=" cannot be a filter value, but a tag page of an older value still opens.
    it.each([...awkward, 'a,b', 'a=b'])('round-trips %s through the path', (value) => {
      const [, , rawName, rawValue, ...rest] = tagPagePath('odd', value).split('/');
      expect(rest).toEqual([]);
      expect(readTagPagePair(rawName!, rawValue!)).toEqual({ name: 'odd', value });
    });

    it.each(awkward)('round-trips %s through the Requests filter URL', (value) => {
      const href = tagRequestsHref('odd', value);
      expect(href.startsWith('/messages?')).toBe(true);
      const search = new URLSearchParams(href.slice('/messages?'.length));
      expect(readTagFilterState(Object.fromEntries(search))).toEqual({
        tagFilters: { odd: value },
        error: null,
      });
    });

    it('sends a value of "." or ".." to the Requests log: no path can hold it', () => {
      expect(tagPagePath('odd', '.')).toBe('/messages?tag.odd=.');
      expect(tagPagePath('odd', '..')).toBe('/messages?tag.odd=..');
      expect(tagPagePath('odd', '...')).toBe('/tags/odd/...');
    });

    it('reads no pair from a segment that is not valid percent-encoding', () => {
      expect(readTagPagePair('project', '%E0%A4%A')).toBeNull();
    });
  });
});
