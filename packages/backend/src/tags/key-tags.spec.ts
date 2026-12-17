import { applyTagChanges, keyTagsError } from './key-tags';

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
