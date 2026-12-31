import { optionalStringListQuery } from './query-params';

describe('optionalStringListQuery', () => {
  it('reads one value, several, or none', () => {
    expect(optionalStringListQuery(undefined, 'models')).toBeUndefined();
    expect(optionalStringListQuery('a', 'models')).toEqual(['a']);
    expect(optionalStringListQuery(['a', 'b'], 'models')).toEqual(['a', 'b']);
  });

  it('refuses an empty list and a value that is no text', () => {
    for (const value of ['', ' ', [], ['a', ''], [{ a: 1 }]]) {
      expect(() => optionalStringListQuery(value as string[], 'models')).toThrow(
        'models must be a list of non-empty strings',
      );
    }
  });
});
