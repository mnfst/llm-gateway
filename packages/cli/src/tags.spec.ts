import {
  TAG_NAME_PATTERN,
  TAG_VALUE_MAX_LENGTH,
  MAX_TAGS_PER_KEY,
  RESERVED_TAG_NAMES,
  formatTags,
  normalizeTagValue,
  tagNameError,
  tagValueError,
  assertTagCount,
  MAX_UNSET_TAGS,
  parseTagFilterFlags,
  parseTagFlags,
  parseUnsetTagFlags,
} from './tags';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const shared = require('manifest-shared');

describe('CLI tag rules', () => {
  it('match manifest-shared (drift guard)', () => {
    expect(TAG_NAME_PATTERN.source).toBe(shared.TAG_NAME_PATTERN.source);
    expect(TAG_VALUE_MAX_LENGTH).toBe(shared.TAG_VALUE_MAX_LENGTH);
    expect(MAX_TAGS_PER_KEY).toBe(shared.MAX_TAGS_PER_KEY);
    expect(MAX_TAGS_PER_KEY).toBe(100);
    expect(RESERVED_TAG_NAMES).toEqual(shared.RESERVED_TAG_NAMES);
  });

  it.each([
    'project',
    'a',
    'team_2',
    'x-y',
    'Project',
    'my project',
    '',
    '-x',
    'a'.repeat(41),
    'constructor',
    'prototype',
    '__proto__',
  ])('accepts the name %j exactly when manifest-shared does', (name) => {
    expect(tagNameError(name) === null).toBe(shared.validateTagName(name) === null);
  });

  it.each([
    'weflayr',
    'Acme Corp',
    ' padded ',
    '',
    '   ',
    'a,b',
    'a=b',
    'a\u0007',
    '\nfoo',
    'a\u0085',
    '\u0080x',
    'a\u009f',
    'a\u00a0b',
    'v'.repeat(101),
    'a\ud800b',
    'a\udc00',
    'rocket \ud83d\ude80',
    'web\u200bsite',
    'a\u202eb',
    'a\u2028b',
    'a\u3164b',
    '\uffa0x',
    'a\u115fb',
    '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645',
    '.',
    '..',
    ' .. ',
    '...',
    '\u00a0\u3000',
    'Zu\u0308rich',
  ])('accepts the value %j exactly when manifest-shared does', (value) => {
    expect(tagValueError('n', value) === null).toBe(shared.validateTagValue(value, 'n') === null);
  });

  it('refuses the C1 control characters U+0080-U+009F', () => {
    for (const value of ['a\u0080', 'a\u0085b', '\u009f']) {
      expect(tagValueError('n', value)).toBe('The value of "n" contains a control character.');
    }
    expect(tagValueError('n', 'a\u00a0b')).toBeNull();
  });

  it('validates a flag value before trimming it, then sends it trimmed', () => {
    expect(parseTagFlags(['project= weflayr '])).toEqual({ project: 'weflayr' });
    expect(() => parseTagFlags(['project=weflayr\n'])).toThrow(
      'The value of "project" contains a control character.',
    );
  });

  it('normalizes a value as manifest-shared does: NFC, spaces folded, trimmed', () => {
    for (const value of ['Zu\u0308rich', 'hello\u00a0world', '\u3000web\u2003']) {
      expect(normalizeTagValue(value)).toBe(shared.normalizeTagValue(value));
    }
    expect(parseTagFlags(['city=Zu\u0308rich', 'team=a\u00a0b'])).toEqual({
      city: 'Z\u00fcrich',
      team: 'a b',
    });
  });

  it('refuses an invisible character and a "." or ".." value', () => {
    expect(tagValueError('n', 'web\u200bsite')).toBe(
      'The value of "n" contains an invisible character.',
    );
    expect(tagValueError('n', ' .. ')).toBe('The value of "n" cannot be "." or "..".');
  });

  it('refuses a lone surrogate, which PostgreSQL jsonb cannot store', () => {
    expect(tagValueError('n', 'a\ud800')).toBe('The value of "n" contains an invalid character.');
    expect(tagValueError('n', 'rocket \ud83d\ude80')).toBeNull();
  });

  it('refuses a flag without "=" and a name given twice', () => {
    expect(() => parseTagFlags(['project'])).toThrow(
      '--tag project has no "=" between name and value.',
    );
    expect(() => parseTagFlags(['a=1', 'a=2'])).toThrow('The tag name "a" is given twice.');
    expect(parseTagFlags(undefined)).toEqual({});
  });

  it('parses --unset-tag names and refuses a bad one', () => {
    expect(parseUnsetTagFlags([' team ', 'project'])).toEqual(['team', 'project']);
    expect(parseUnsetTagFlags(undefined)).toEqual([]);
    expect(() => parseUnsetTagFlags(['Team'])).toThrow('has uppercase letters');
  });

  it('takes at most 20 --unset-tag names, the cap of the bulk endpoint', () => {
    const names = Array.from({ length: MAX_UNSET_TAGS }, (_, i) => `n${i}`);
    expect(parseUnsetTagFlags(names)).toHaveLength(20);
    expect(() => parseUnsetTagFlags([...names, 'extra'])).toThrow(
      '--unset-tag removes at most 20 tags per call, and 21 were given.',
    );
  });

  it('gathers repeated filter flags: a name keeps every value, an exact repeat is refused', () => {
    expect(parseTagFilterFlags(['project=website', 'project= docs ', 'team=growth'])).toEqual({
      project: ['website', 'docs'],
      team: ['growth'],
    });
    expect(parseTagFilterFlags(undefined)).toEqual({});
    expect(() => parseTagFilterFlags(['team=a', 'team= a'])).toThrow(
      'The filter team=a is given twice.',
    );
    expect(() => parseTagFilterFlags(['team=a,b'])).toThrow('contains a comma');
  });

  it('checks the 100-tag ceiling of a key', () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
    expect(() => assertTagCount(full)).not.toThrow();
    expect(() => assertTagCount({ ...full, extra: 'v' })).toThrow(
      'A key holds at most 100 tags, and this one would hold 101.',
    );
  });

  it('refuses the reserved names with the shared sentence (LEAD-D9)', () => {
    expect(tagNameError('__proto__')).toBe('The tag name "__proto__" is reserved.');
    expect(tagNameError('constructor')).toBe(shared.validateTagName('constructor'));
  });

  it('formats a tag map as "name: value" pairs', () => {
    expect(formatTags({ project: 'x', team: 'y' })).toBe('project: x, team: y');
    // Database order puts shorter names first; the column sorts by name.
    expect(formatTags({ team: 'y', project: 'x', client: 'z' })).toBe(
      'client: z, project: x, team: y',
    );
    expect(formatTags(undefined)).toBe('');
    expect(formatTags(null)).toBe('');
  });
});
