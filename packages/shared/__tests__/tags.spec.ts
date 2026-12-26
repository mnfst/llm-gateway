import {
  MAX_TAG_FILTER_VALUES,
  tagFilterValues,
  ANALYTICS_GROUP_BY_PATTERN,
  TAG_FILTER_PARAM_PREFIX,
  TAG_NAME_PATTERN,
  TAG_VALUE_MAX_LENGTH,
  RESERVED_TAG_NAMES,
  MAX_TAGS_PER_KEY,
  MAX_TAG_FILTERS,
  NO_TAG_SERIES_KEY,
  MAX_TAG_SERIES,
  OTHER_TAG_SERIES_KEY,
  TAG_SERIES_VALUE_PREFIX,
  tagSeriesValue,
  SUGGESTED_TAG_NAMES,
  PLATFORM_FILTER_KEY,
  PLATFORM_FILTER_PARAM,
  PLATFORM_GROUP_BY,
  formatTag,
  normalizeTagValue,
  trimTagFilters,
  trimTagValues,
  validateTagFilters,
  tagFilterNameCount,
  validateTagName,
  validateTagValue,
  validateTags,
  sameTags,
} from '../src/tags';
import * as shared from '../src';

describe('tag constants', () => {
  it('match the plan', () => {
    expect(TAG_NAME_PATTERN.source).toBe('^[a-z0-9][a-z0-9_-]{0,39}$');
    expect(TAG_VALUE_MAX_LENGTH).toBe(100);
    expect(MAX_TAGS_PER_KEY).toBe(100);
    expect(SUGGESTED_TAG_NAMES).toEqual(['user', 'project', 'client', 'team']);
  });

  it('are exported from the package index', () => {
    expect(shared.trimTagFilters).toBe(trimTagFilters);
    expect(shared.normalizeTagValue).toBe(normalizeTagValue);
    expect(shared.formatTag).toBe(formatTag);
    expect(shared.MAX_TAGS_PER_KEY).toBe(100);
    expect(shared.MAX_LISTED_TAG_VALUES).toBe(100);
  });
});

describe('reserved tag names (LEAD-D9)', () => {
  it.each(['constructor', 'prototype', '__proto__'])('refuses %s everywhere', (name) => {
    expect(RESERVED_TAG_NAMES).toContain(name);
    expect(shared.RESERVED_TAG_NAMES).toBe(RESERVED_TAG_NAMES);
    expect(validateTagName(name)).toBe(`The tag name "${name}" is reserved.`);
    expect(validateTags({ [name]: 'x' })).toBe(`The tag name "${name}" is reserved.`);
    expect(validateTagFilters({ [name]: 'x' })).toBe(`The tag name "${name}" is reserved.`);
  });

  it('accepts names that only contain a reserved word', () => {
    expect(validateTagName('constructors')).toBeNull();
    expect(validateTagName('my-prototype')).toBeNull();
  });
});

describe('validateTagName', () => {
  it.each(['project', 'a', '0', 'client_id', 'team-1', 'a'.repeat(40)])('accepts %s', (name) => {
    expect(validateTagName(name)).toBeNull();
  });

  it.each([
    [42, 'A tag name must be a string.'],
    ['', 'A tag name is empty.'],
    ['my project', 'The tag name "my project" contains a space.'],
    ['Project', 'The tag name "Project" has uppercase letters, use lowercase.'],
    ['a'.repeat(41), `The tag name "${'a'.repeat(41)}" is longer than 40 characters.`],
    ['-lead', 'The tag name "-lead" can only use lowercase letters'],
    ['a.b', 'The tag name "a.b" can only use lowercase letters'],
  ])('refuses %p', (name, message) => {
    expect(validateTagName(name)).toContain(message);
  });
});

describe('validateTagValue', () => {
  it.each(['weflayr', 'Acme Corp', 'x'.repeat(100), '  padded  '])('accepts %p', (value) => {
    expect(validateTagValue(value)).toBeNull();
  });

  it.each([
    [7, 'The tag value must be a string.'],
    ['', 'The tag value is empty.'],
    ['   ', 'The tag value is empty.'],
    ['x'.repeat(101), 'The tag value is longer than 100 characters.'],
    ['a,b', 'The tag value contains a comma.'],
    ['a=b', 'The tag value contains an equals sign.'],
    ['a\u0007b', 'The tag value contains a control character.'],
    ['\nfoo', 'The tag value contains a control character.'],
    ['foo\t', 'The tag value contains a control character.'],
    [' foo\u007f', 'The tag value contains a control character.'],
    ['a\u0080b', 'The tag value contains a control character.'],
    ['a\u0085b', 'The tag value contains a control character.'],
    ['a\u009fb', 'The tag value contains a control character.'],
    ['a\ud800b', 'The tag value contains an invalid character.'],
    ['a\udc00', 'The tag value contains an invalid character.'],
  ])('refuses %p', (value, message) => {
    expect(validateTagValue(value)).toBe(message);
  });

  it('accepts a whole surrogate pair and characters just past the C1 range', () => {
    expect(validateTagValue('rocket \ud83d\ude80')).toBeNull();
    expect(validateTagValue('x\u00a0y')).toBeNull();
    expect(validateTagValue('caf\u00e9')).toBeNull();
  });

  it('names the tag when given one', () => {
    expect(validateTagValue('', 'project')).toBe('The value of "project" is empty.');
  });
});

describe('validateTags', () => {
  it('accepts an empty map and a full one', () => {
    expect(validateTags({})).toBeNull();
    const full = Object.fromEntries(
      Array.from({ length: MAX_TAGS_PER_KEY }, (_, i) => [`n${i}`, 'v']),
    );
    expect(validateTags(full)).toBeNull();
  });

  it.each([null, [], 'project=x', 3])('refuses the non-object %p', (tags) => {
    expect(validateTags(tags)).toBe('Tags must be an object of name: value pairs.');
  });

  it('refuses a tag past the technical ceiling', () => {
    const over = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`n${i}`, 'v']));
    expect(validateTags(over)).toBe('A key holds at most 100 tags, and this one would hold 101.');
  });

  it('honours a custom maximum', () => {
    expect(validateTags({ a: '1', b: '2' }, 1)).toContain('at most 1 tags');
  });

  it('names a bad name or a bad value', () => {
    expect(validateTags({ 'my project': 'x' })).toBe('The tag name "my project" contains a space.');
    expect(validateTags({ project: '' })).toBe('The value of "project" is empty.');
    expect(validateTags({ project: 3 })).toBe('The value of "project" must be a string.');
  });
});

describe('trimTagValues and trimTagFilters', () => {
  it('trim values only', () => {
    expect(trimTagValues({ project: '  web  ' })).toEqual({ project: 'web' });
    expect(trimTagFilters({ project: ' web ', team: [' a', 'b '] })).toEqual({
      project: 'web',
      team: ['a', 'b'],
    });
  });
});

describe('normalizeTagValue: one spelling per value', () => {
  it('composes to NFC, so the two spellings of "é" are one value', () => {
    expect(normalizeTagValue('Zu\u0308rich')).toBe('Z\u00fcrich');
    expect(normalizeTagValue('Z\u00fcrich')).toBe('Z\u00fcrich');
    expect(trimTagValues({ city: 'Zu\u0308rich' })).toEqual({ city: 'Z\u00fcrich' });
  });

  it('folds every space character to a plain space, then trims', () => {
    expect(normalizeTagValue('hello\u00a0world')).toBe('hello world');
    expect(normalizeTagValue('\u3000web\u2003')).toBe('web');
  });

  it('normalizes filters the same way', () => {
    expect(trimTagFilters({ city: 'Zu\u0308rich', team: ['a\u00a0b', ' c '] })).toEqual({
      city: 'Z\u00fcrich',
      team: ['a b', 'c'],
    });
    expect(validateTagFilters({ city: ['Zu\u0308rich', 'Z\u00fcrich'] })).toBe(
      'The filter on "city" lists the same value twice.',
    );
  });
});

describe('invisible characters and dot segments', () => {
  it.each([
    ['a zero-width space', 'web\u200bsite'],
    ['a right-to-left override', 'a\u202eb'],
    ['a byte order mark', '\ufeffweb'],
    ['a zero-width joiner', 'a\u200db'],
    ['a line separator', 'a\u2028b'],
    ['a paragraph separator', 'a\u2029b'],
    ['a Hangul choseong filler', 'a\u115fb'],
    ['a Hangul jungseong filler', 'a\u1160b'],
    ['a Hangul filler', 'web\u3164'],
    ['a halfwidth Hangul filler', '\uffa0web'],
  ])('refuses %s', (_label, value) => {
    expect(validateTagValue(value, 'project')).toBe(
      'The value of "project" contains an invisible character.',
    );
    expect(validateTags({ project: value })).toBe(
      'The value of "project" contains an invisible character.',
    );
    expect(validateTagFilters({ project: value })).toBe(
      'The value of "project" contains an invisible character.',
    );
  });

  it.each(['.', '..', ' .. ', '\u00a0.'])('refuses the value %j', (value) => {
    expect(validateTagValue(value)).toBe('The tag value cannot be "." or "..".');
  });

  it('accepts a zero-width non-joiner, which Persian and Indic spelling need', () => {
    expect(validateTagValue('\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645')).toBeNull();
    expect(validateTags({ team: '\u0928\u094d\u200c\u0928' })).toBeNull();
  });

  it('accepts dots inside a value', () => {
    expect(validateTagValue('...')).toBeNull();
    expect(validateTagValue('v1.2')).toBeNull();
  });

  it('measures emptiness and length on the normalized value', () => {
    expect(validateTagValue('\u00a0\u3000')).toBe('The tag value is empty.');
    const decomposed = 'e\u0301'.repeat(TAG_VALUE_MAX_LENGTH);
    expect(decomposed.length).toBe(TAG_VALUE_MAX_LENGTH * 2);
    expect(validateTagValue(decomposed)).toBeNull();
    expect(validateTagValue(`${'a'.repeat(TAG_VALUE_MAX_LENGTH)}\u00a0`)).toBeNull();
  });
});

describe('formatTag', () => {
  it('prints name: value', () => {
    expect(formatTag('project', 'weflayr')).toBe('project: weflayr');
  });
});

describe('tag analytics constants (S4)', () => {
  it('names the filter prefix, the "no tag" series and the filter size', () => {
    expect(TAG_FILTER_PARAM_PREFIX).toBe('tag.');
    expect(NO_TAG_SERIES_KEY).toBe('__none__');
    expect(MAX_TAG_FILTERS).toBe(20);
  });

  it('caps a tag group-by at 20 value series and names the rest "__other__"', () => {
    expect(MAX_TAG_SERIES).toBe(20);
    expect(OTHER_TAG_SERIES_KEY).toBe('__other__');
    expect(shared.OTHER_TAG_SERIES_KEY).toBe(OTHER_TAG_SERIES_KEY);
    // A value series is prefixed, so no tag value can take the key.
    expect(tagSeriesValue(OTHER_TAG_SERIES_KEY)).toBeNull();
  });

  it('names the platform filter and group-by', () => {
    expect(PLATFORM_FILTER_KEY).toBe('@platform');
    expect(PLATFORM_FILTER_PARAM).toBe('platform');
    expect(PLATFORM_GROUP_BY).toBe('platform');
    expect(shared.PLATFORM_FILTER_KEY).toBe(PLATFORM_FILTER_KEY);
    expect(shared.PLATFORM_GROUP_BY).toBe(PLATFORM_GROUP_BY);
  });

  it('accepts group_by key, platform or tag.<name> only', () => {
    expect(ANALYTICS_GROUP_BY_PATTERN.test('key')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('platform')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('platforms')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.constructor')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.prototype')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.constructors')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.team')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.a_b-1')).toBe(true);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.Team')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('tag.')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test('provider')).toBe(false);
    expect(ANALYTICS_GROUP_BY_PATTERN.test(`tag.${'a'.repeat(41)}`)).toBe(false);
  });

  it('reads the value of a prefixed series key, and null for any other key', () => {
    expect(TAG_SERIES_VALUE_PREFIX).toBe('v:');
    expect(tagSeriesValue('v:growth')).toBe('growth');
    expect(tagSeriesValue('v:hour')).toBe('hour');
    expect(tagSeriesValue('v:__none__')).toBe('__none__');
    expect(tagSeriesValue(NO_TAG_SERIES_KEY)).toBeNull();
    expect(tagSeriesValue('demo-agent')).toBeNull();
  });

  it('exports them from the package root', () => {
    expect(shared.validateTagFilters).toBe(validateTagFilters);
    expect(shared.NO_TAG_SERIES_KEY).toBe(NO_TAG_SERIES_KEY);
    expect(shared.tagSeriesValue).toBe(tagSeriesValue);
    expect(shared.TAG_SERIES_VALUE_PREFIX).toBe(TAG_SERIES_VALUE_PREFIX);
  });
});

describe('validateTagFilters', () => {
  it('accepts an empty filter and valid pairs', () => {
    expect(validateTagFilters({})).toBeNull();
    expect(validateTagFilters({ project: 'website', team: 'growth' })).toBeNull();
  });

  it('refuses a comma, an equals sign or a lone surrogate in a value, as a key does', () => {
    expect(validateTagFilters({ project: 'a,b' })).toBe('The value of "project" contains a comma.');
    expect(validateTagFilters({ project: 'a=b' })).toBe(
      'The value of "project" contains an equals sign.',
    );
    expect(validateTagFilters({ project: 'a\ud800' })).toBe(
      'The value of "project" contains an invalid character.',
    );
  });

  it('compares values trimmed, so " a" and "a" are the same value', () => {
    expect(validateTagFilters({ team: [' a', 'a '] })).toBe(
      'The filter on "team" lists the same value twice.',
    );
  });

  it('refuses anything but an object', () => {
    const sentence = 'Tag filters must be an object of name: value pairs.';
    expect(validateTagFilters(null)).toBe(sentence);
    expect(validateTagFilters('project=website')).toBe(sentence);
    expect(validateTagFilters([['project', 'website']])).toBe(sentence);
  });

  it('refuses more names than a filter holds', () => {
    const filters = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS + 1 }, (_, i) => [`n${i}`, 'v']),
    );
    expect(validateTagFilters(filters)).toBe(
      `A filter holds at most ${MAX_TAG_FILTERS} tags, and this one holds ${MAX_TAG_FILTERS + 1}.`,
    );
    expect(validateTagFilters({ a: '1', b: '2' }, 1)).toBe(
      'A filter holds at most 1 tags, and this one holds 2.',
    );
  });

  it('names a bad name', () => {
    expect(validateTagFilters({ Team: 'x' })).toBe(
      'The tag name "Team" has uppercase letters, use lowercase.',
    );
  });

  it('accepts several values of one name, which combine with OR', () => {
    expect(validateTagFilters({ team: ['a', 'b'], project: 'website' })).toBeNull();
  });

  it('refuses an empty list, a repeated value and too many values of one name', () => {
    expect(validateTagFilters({ team: [] })).toBe('The filter on "team" has no value.');
    expect(validateTagFilters({ team: ['a', 'a'] })).toBe(
      'The filter on "team" lists the same value twice.',
    );
    const many = Array.from({ length: MAX_TAG_FILTER_VALUES + 1 }, (_, i) => `v${i}`);
    expect(validateTagFilters({ team: many })).toBe(
      `A filter holds at most ${MAX_TAG_FILTER_VALUES} values of "team", and this one holds ${many.length}.`,
    );
  });

  it('reads the values of a filter name whatever its shape', () => {
    expect(tagFilterValues('a')).toEqual(['a']);
    expect(tagFilterValues(['a', 'b'])).toEqual(['a', 'b']);
    expect(tagFilterValues(undefined)).toEqual([]);
  });

  it('names a bad value', () => {
    expect(validateTagFilters({ team: '' })).toBe('The value of "team" is empty.');
    expect(validateTagFilters({ team: ['a', 2] })).toBe('The value of "team" must be a string.');
    expect(validateTagFilters({ team: 'a\nb' })).toBe(
      'The value of "team" contains a control character.',
    );
  });
});

describe('validateTagFilters on the platform key', () => {
  it('accepts one or several known platforms, next to tag names', () => {
    expect(validateTagFilters({ [PLATFORM_FILTER_KEY]: 'openclaw' })).toBeNull();
    expect(
      validateTagFilters({ [PLATFORM_FILTER_KEY]: ['openclaw', 'hermes'], team: 'growth' }),
    ).toBeNull();
  });

  it('refuses an unknown platform, a non-string, an empty list and a repeat', () => {
    expect(validateTagFilters({ [PLATFORM_FILTER_KEY]: 'nope' })).toBe('Unknown platform: nope.');
    expect(validateTagFilters({ [PLATFORM_FILTER_KEY]: ['openclaw', 3] })).toBe(
      'Unknown platform: 3.',
    );
    expect(validateTagFilters({ [PLATFORM_FILTER_KEY]: [] })).toBe(
      'The platform filter has no value.',
    );
    expect(validateTagFilters({ [PLATFORM_FILTER_KEY]: ['hermes', 'hermes'] })).toBe(
      'The platform filter lists the same platform twice.',
    );
  });

  it('does not count the platform toward the tag names cap', () => {
    const names = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS }, (_, i) => [`n${i}`, 'v']),
    );
    expect(tagFilterNameCount({ ...names, [PLATFORM_FILTER_KEY]: 'openclaw' })).toBe(
      MAX_TAG_FILTERS,
    );
    expect(validateTagFilters({ ...names, [PLATFORM_FILTER_KEY]: 'openclaw' })).toBeNull();
    expect(validateTagFilters({ ...names, extra: 'v', [PLATFORM_FILTER_KEY]: 'openclaw' })).toBe(
      `A filter holds at most ${MAX_TAG_FILTERS} tags, and this one holds ${MAX_TAG_FILTERS + 1}.`,
    );
  });

  it('checks the names after the platform key', () => {
    expect(validateTagFilters({ [PLATFORM_FILTER_KEY]: 'openclaw', Team: 'x' })).toBe(
      'The tag name "Team" has uppercase letters, use lowercase.',
    );
  });
});

describe('sameTags', () => {
  it('compares names and values in any order', () => {
    expect(sameTags({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(sameTags({}, {})).toBe(true);
    expect(sameTags({ a: '1' }, { a: '2' })).toBe(false);
    expect(sameTags({ a: '1' }, { b: '1' })).toBe(false);
    expect(sameTags({ a: '1' }, { a: '1', b: '2' })).toBe(false);
  });

  it('does not count an inherited property as a tag', () => {
    expect(sameTags({ constructor: 'x' }, {})).toBe(false);
    expect(sameTags({ toString: 'x' }, { valueOf: 'y' })).toBe(false);
  });
});
