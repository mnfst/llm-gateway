import { BadRequestException } from '@nestjs/common';
import {
  applyTagChanges,
  droppedPairs,
  keyTagsError,
  nextKeyTags,
  sameTags,
  tagFieldsSent,
  writtenTags,
} from './key-tags';

describe('applyTagChanges', () => {
  it('applies set, then unset', () => {
    expect(applyTagChanges({ a: '1', b: '2' }, { b: '3', c: '4' }, ['a', 'c'])).toEqual({
      b: '3',
    });
  });

  it('leaves the tags alone with no change', () => {
    expect(applyTagChanges({ a: '1' })).toEqual({ a: '1' });
  });
});

describe('keyTagsError', () => {
  it('accepts a key at the technical ceiling', () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
    expect(keyTagsError('k', full)).toBeNull();
  });

  it('refuses a tag past the ceiling and names the key', () => {
    const over = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`n${i}`, 'v']));
    expect(keyTagsError('bulk-a', over)).toBe(
      'Key "bulk-a" would hold 101 tags. A key holds at most 100.',
    );
  });
});

describe('sameTags', () => {
  it('compares names and values in any order', () => {
    expect(sameTags({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
    expect(sameTags({ a: '1' }, { a: '2' })).toBe(false);
    expect(sameTags({ a: '1' }, { b: '1' })).toBe(false);
    expect(sameTags({ a: '1' }, { a: '1', b: '2' })).toBe(false);
  });
});

describe('tagFieldsSent', () => {
  it('is true when any tag field is sent, an empty one included', () => {
    expect(tagFieldsSent({})).toBe(false);
    expect(tagFieldsSent({ tags: {} })).toBe(true);
    expect(tagFieldsSent({ setTags: {} })).toBe(true);
    expect(tagFieldsSent({ unsetTags: [] })).toBe(true);
  });
});

describe('nextKeyTags', () => {
  const current = { team: 'growth', env: 'prod' };

  it('replaces the map with tags, normalized', () => {
    expect(nextKeyTags(current, { tags: { project: ' web ' } })).toEqual({ project: 'web' });
  });

  it('sets then unsets on the current map, leaving the other tags', () => {
    expect(
      nextKeyTags(current, { setTags: { project: 'web site', team: 'data' }, unsetTags: ['env'] }),
    ).toEqual({ team: 'data', project: 'web site' });
    expect(nextKeyTags(current, { unsetTags: ['team'] })).toEqual({ env: 'prod' });
  });

  it('answers the current map when no tag field is sent', () => {
    expect(nextKeyTags(current, {})).toBe(current);
  });

  it('refuses both forms at once', () => {
    expect(() => nextKeyTags(current, { tags: {}, setTags: { a: 'b' } })).toThrow(
      new BadRequestException(
        'Send tags to replace the map, or set_tags / unset_tags to change it, not both.',
      ),
    );
    expect(() => nextKeyTags(current, { tags: {}, unsetTags: ['a'] })).toThrow(BadRequestException);
  });

  it.each([
    [{ tags: null }, 'tags: Tags must be an object of name: value pairs.'],
    [{ setTags: null }, 'set_tags: Tags must be an object of name: value pairs.'],
    [{ setTags: { a: 'x​y' } }, 'set_tags: The value of "a" contains an invisible character.'],
    [{ unsetTags: 'team' }, 'unset_tags: Send a list of tag names.'],
    [
      { unsetTags: ['Team'] },
      'unset_tags: The tag name "Team" has uppercase letters, use lowercase.',
    ],
  ])('refuses a malformed field %j with a sentence that names it', (changes, message) => {
    expect(() => nextKeyTags(current, changes as never)).toThrow(new BadRequestException(message));
  });

  it('leaves the 100-tag ceiling of the merged map to keyTagsError', () => {
    const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
    const next = nextKeyTags(full, { setTags: { extra: 'v' } });
    expect(keyTagsError('k', next)).toBe('Key "k" would hold 101 tags. A key holds at most 100.');
  });
});

describe('droppedPairs', () => {
  it('lists the pairs removed or given another value', () => {
    expect(droppedPairs({ a: '1', b: '2', c: '3' }, { a: '1', b: 'x' })).toEqual([
      ['b', '2'],
      ['c', '3'],
    ]);
    expect(droppedPairs({}, { a: '1' })).toEqual([]);
  });
});

describe('writtenTags', () => {
  it('is the whole map on a replace', () => {
    expect(writtenTags({ tags: { a: '1' } }, { a: '1' })).toEqual({ a: '1' });
  });

  it('is the set pairs that stay on a change', () => {
    expect(
      writtenTags({ setTags: { a: ' 1 ', b: '2' }, unsetTags: ['b'] }, { a: '1', c: '3' }),
    ).toEqual({ a: '1' });
    expect(writtenTags({ unsetTags: ['a'] }, {})).toEqual({});
  });
});
