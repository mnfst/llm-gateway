import { isListId, normalizeListViewColumns, validateListViewColumns } from './list-view-rules';

describe('list view rules', () => {
  it('knows the lists whose columns can be chosen', () => {
    expect(isListId('keys')).toBe(true);
    expect(isListId('requests')).toBe(true);
    expect(isListId('models')).toBe(false);
  });

  it('accepts built-in ids and tag columns', () => {
    expect(
      validateListViewColumns([
        { id: 'key' },
        { id: 'last_active' },
        { id: 'totalTokens' },
        { id: 'platform' },
        { id: 'tag:team', label: 'Team' },
      ]),
    ).toBeNull();
    expect(validateListViewColumns([])).toBeNull();
  });

  it('refuses an id listed twice', () => {
    expect(validateListViewColumns([{ id: 'key' }, { id: 'key' }])).toBe(
      'The column "key" is listed twice.',
    );
  });

  it('refuses a tag column whose name breaks the tag name rules', () => {
    expect(validateListViewColumns([{ id: 'tag:Bad Name' }])).toContain('Bad Name');
    expect(validateListViewColumns([{ id: 'tag:' }])).not.toBeNull();
  });

  it('refuses an id that is neither a built-in column nor a tag column', () => {
    expect(validateListViewColumns([{ id: 'drop table' }])).toBe(
      '"drop table" is not a column id.',
    );
    expect(validateListViewColumns([{ id: '9lives' }])).not.toBeNull();
  });

  it('stores a trimmed heading and drops a blank one', () => {
    expect(
      normalizeListViewColumns([
        { id: 'key', label: '  Name ' },
        { id: 'cost', label: '   ' },
        { id: 'tags' },
      ]),
    ).toEqual([{ id: 'key', label: 'Name' }, { id: 'cost' }, { id: 'tags' }]);
  });
});
