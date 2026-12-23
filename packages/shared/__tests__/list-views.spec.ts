import {
  LIST_VIEW_DEFINITIONS,
  applyListViewAction,
  availableColumnIds,
  defaultColumnLabel,
  isListViewId,
  matchColumnRef,
  resolveColumnRef,
  resolveListView,
  tagColumnId,
  tagNameOfColumn,
  type ListViewAction,
  type ListViewContext,
  type ListViewDefinition,
  type SavedListView,
} from '../src/list-views';

const KEYS = LIST_VIEW_DEFINITIONS.keys;
const CTX: ListViewContext = { tagNames: ['team', 'client'], hasPlatform: true };
const ids = (columns: Array<{ id: string }>) => columns.map((column) => column.id);
const view = (saved: SavedListView | null, context = CTX, definition = KEYS) =>
  resolveListView(definition, context, saved);
function apply(
  saved: SavedListView | null,
  action: ListViewAction,
  context = CTX,
  definition: ListViewDefinition = KEYS,
) {
  const result = applyListViewAction(definition, context, saved, action);
  if (result.error !== undefined) throw new Error(result.error);
  return result;
}
const error = (saved: SavedListView | null, action: ListViewAction) =>
  applyListViewAction(KEYS, CTX, saved, action).error;

describe('list view ids and columns', () => {
  it('knows the lists and the tag columns', () => {
    expect(isListViewId('keys')).toBe(true);
    expect(isListViewId('models')).toBe(false);
    expect(tagColumnId('team')).toBe('tag:team');
    expect(tagNameOfColumn('tag:team')).toBe('team');
    expect(tagNameOfColumn('cost')).toBeNull();
  });

  it('names a column after its tag, the platform, or the built-in heading', () => {
    expect(defaultColumnLabel('tag:team', KEYS)).toBe('team');
    expect(defaultColumnLabel('platform', KEYS)).toBe('Platform');
    expect(defaultColumnLabel('last_active', KEYS)).toBe('Last active');
    expect(defaultColumnLabel('unknown', KEYS)).toBe('unknown');
  });

  it('gives a column to the platform and to every tag name, sorted, before Tags', () => {
    expect(
      availableColumnIds(KEYS, { tagNames: ['team', 'client', 'team'], hasPlatform: true }),
    ).toEqual([
      'key',
      'platform',
      'tag:client',
      'tag:team',
      'tags',
      'requests',
      'tokens',
      'cost',
      'last_active',
    ]);
    expect(availableColumnIds(KEYS, { tagNames: [], hasPlatform: false })).toEqual(KEYS.base);
    // A list without a Tags column takes them at the end.
    const bare: ListViewDefinition = { base: ['a'], labels: {}, locked: [], defaultHidden: [] };
    expect(availableColumnIds(bare, { tagNames: ['x'], hasPlatform: false })).toEqual([
      'a',
      'tag:x',
    ]);
  });
});

describe('resolveListView', () => {
  it('shows every tag column and hides the Tags chips until a view is saved', () => {
    const resolved = view(null);
    expect(ids(resolved.columns)).toEqual([
      'key',
      'platform',
      'tag:client',
      'tag:team',
      'requests',
      'tokens',
      'cost',
      'last_active',
    ]);
    expect(ids(resolved.hidden)).toEqual(['tags']);
  });

  it('keeps the saved order, headings and hidden columns', () => {
    const saved: SavedListView = {
      columns: [{ id: 'cost' }, { id: 'tag:team', label: 'Team' }, { id: 'key' }, { id: 'cost' }],
      hidden: ['tag:client', 'tokens', 'key'],
    };
    const resolved = view(saved);
    // A locked column always shows, and an id saved twice counts once.
    expect(resolved.columns.filter((c) => ['cost', 'tag:team', 'key'].includes(c.id))).toEqual([
      { id: 'cost' },
      { id: 'tag:team', label: 'Team' },
      { id: 'key' },
    ]);
    expect(ids(resolved.hidden).sort()).toEqual(['tag:client', 'tokens']);
    // The Tags chips were shown by saving a view that does not hide them.
    expect(ids(resolved.columns)).toContain('tags');
  });

  it('gives a new tag name its column in a view that was already arranged', () => {
    const saved: SavedListView = {
      columns: [{ id: 'key' }, { id: 'cost' }, { id: 'tag:team' }, { id: 'requests' }],
      hidden: ['tags', 'tag:client'],
    };
    const resolved = view(saved, { tagNames: ['team', 'client', 'workflow'], hasPlatform: true });
    // After the last tag or platform column of the saved order.
    expect(ids(resolved.columns)).toEqual([
      'key',
      'cost',
      'last_active',
      'tag:team',
      'platform',
      'tag:workflow',
      'requests',
      'tokens',
    ]);
    // A hidden tag stays hidden.
    expect(ids(resolved.hidden)).toContain('tag:client');
  });

  it('places a first tag column, and a built-in one, after what precedes it by default', () => {
    const saved: SavedListView = { columns: [{ id: 'cost' }, { id: 'key' }], hidden: [] };
    const resolved = view(saved, { tagNames: ['team'], hasPlatform: false });
    expect(ids(resolved.columns)).toEqual([
      'cost',
      'last_active',
      'key',
      'tag:team',
      'tags',
      'requests',
      'tokens',
    ]);
    // Nothing precedes the first built-in column: it goes first.
    const noKey: SavedListView = { columns: [{ id: 'cost' }], hidden: [] };
    expect(ids(view(noKey, { tagNames: [], hasPlatform: false }).columns)[0]).toBe('key');
  });

  it('skips a saved column the list no longer has', () => {
    const saved: SavedListView = { columns: [{ id: 'tag:gone' }, { id: 'key' }], hidden: [] };
    expect(ids(view(saved).columns)).not.toContain('tag:gone');
  });
});

describe('resolveColumnRef', () => {
  it('reads an id, a tag name or a default heading', () => {
    expect(resolveColumnRef(KEYS, CTX, 'tag:team')).toBe('tag:team');
    expect(resolveColumnRef(KEYS, CTX, ' team ')).toBe('tag:team');
    expect(resolveColumnRef(KEYS, CTX, 'cost')).toBe('cost');
    expect(resolveColumnRef(KEYS, CTX, 'Last Active')).toBe('last_active');
    expect(resolveColumnRef(KEYS, CTX, 'workflow')).toBeNull();
  });

  it('reads the heading the list shows once a column is renamed', () => {
    const saved: SavedListView = { columns: [{ id: 'tag:team', label: 'Squad' }], hidden: [] };
    expect(resolveColumnRef(KEYS, CTX, 'squad', saved)).toBe('tag:team');
    // Its tag name still names it, and a hidden column answers too.
    expect(resolveColumnRef(KEYS, CTX, 'team', saved)).toBe('tag:team');
    expect(resolveColumnRef(KEYS, CTX, 'Tags', saved)).toBe('tags');
  });

  it('names every column an ambiguous reference could mean', () => {
    const context: ListViewContext = { tagNames: ['team', 'squad'], hasPlatform: false };
    const saved: SavedListView = { columns: [{ id: 'tag:team', label: 'Squad' }], hidden: [] };
    expect(matchColumnRef(KEYS, context, 'squad', saved).sort()).toEqual(['tag:squad', 'tag:team']);
    expect(resolveColumnRef(KEYS, context, 'squad', saved)).toBeNull();
    // An id is never ambiguous.
    expect(matchColumnRef(KEYS, context, 'tag:squad', saved)).toEqual(['tag:squad']);
  });
});

describe('a column whose tag no key carries for a while', () => {
  const NO_TEAM: ListViewContext = { tagNames: ['client'], hasPlatform: true };
  const arranged = apply(
    apply(null, { action: 'rename', column: 'tag:team', label: 'Squad' }).saved,
    { action: 'move', column: 'tag:team', position: 'first' },
  ).saved;

  it('keeps its place and its heading through other changes', () => {
    expect(ids(view(arranged, NO_TEAM).columns)).not.toContain('tag:team');
    const later = apply(arranged, { action: 'hide', column: 'cost' }, NO_TEAM).saved;
    expect(later.columns[0]).toEqual({ id: 'tag:team', label: 'Squad' });
    const back = view(later);
    expect(back.columns[0]).toEqual({ id: 'tag:team', label: 'Squad' });
    expect(ids(back.columns)).not.toContain('cost');
  });

  it('cannot be changed or used as a move target while it is away', () => {
    const act = (action: ListViewAction) =>
      applyListViewAction(KEYS, NO_TEAM, arranged, action).error;
    expect(act({ action: 'hide', column: 'tag:team' })).toBe(
      'There is no column "tag:team" in this list.',
    );
    expect(act({ action: 'move', column: 'cost', before: 'tag:team' })).toBe(
      'There is no column "tag:team" in this list.',
    );
  });

  it('drops a saved id that is neither a column of the list nor a tag column', () => {
    const saved: SavedListView = { columns: [{ id: 'nope' }, { id: 'key' }], hidden: [] };
    const next = apply(saved, { action: 'hide', column: 'cost' }).saved;
    expect(ids(next.columns)).not.toContain('nope');
  });
});

describe('applyListViewAction', () => {
  it('hides and shows a column, and keeps the rest of the default view', () => {
    const hidden = apply(null, { action: 'hide', column: 'tag:client' });
    expect(hidden.changed).toBe(true);
    expect(hidden.saved.hidden).toEqual(['tag:client', 'tags']);
    expect(ids(view(hidden.saved).columns)).not.toContain('tag:client');
    const shown = apply(hidden.saved, { action: 'show', column: 'tag:client' });
    expect(shown.saved.hidden).toEqual(['tags']);
    expect(ids(view(shown.saved).columns)).toEqual(ids(view(null).columns));
    // The Tags chips come on demand.
    const chips = apply(null, { action: 'show', column: 'tags' });
    expect(ids(view(chips.saved).columns)).toContain('tags');
  });

  it('says so when nothing changes', () => {
    expect(apply(null, { action: 'show', column: 'cost' }).changed).toBe(false);
    expect(apply(null, { action: 'hide', column: 'tags' }).changed).toBe(false);
    expect(apply(null, { action: 'rename', column: 'cost', label: ' Cost ' }).changed).toBe(false);
    expect(apply(null, { action: 'move', column: 'key', position: 'first' }).changed).toBe(false);
    expect(apply(null, { action: 'move', column: 'cost', before: 'cost' }).changed).toBe(false);
  });

  it('renames a column and restores its default heading', () => {
    const renamed = apply(null, { action: 'rename', column: 'tag:team', label: '  Team ' });
    expect(view(renamed.saved).columns.find((c) => c.id === 'tag:team')).toEqual({
      id: 'tag:team',
      label: 'Team',
    });
    for (const label of ['', 'team']) {
      const back = apply(renamed.saved, { action: 'rename', column: 'tag:team', label });
      expect(back.changed).toBe(true);
      expect(view(back.saved).columns.find((c) => c.id === 'tag:team')).toEqual({ id: 'tag:team' });
    }
  });

  it('moves a column before or after another one, first or last', () => {
    const order = (action: ListViewAction) => ids(view(apply(null, action).saved).columns);
    expect(order({ action: 'move', column: 'cost', before: 'key' })[0]).toBe('cost');
    expect(order({ action: 'move', column: 'cost', after: 'key' })[1]).toBe('cost');
    expect(order({ action: 'move', column: 'cost', position: 'first' })[0]).toBe('cost');
    expect(order({ action: 'move', column: 'key', position: 'last' }).at(-1)).toBe('key');
  });

  it('keeps a hidden column of another tag hidden across changes', () => {
    const first = apply(null, { action: 'hide', column: 'tag:client' });
    const second = apply(first.saved, { action: 'move', column: 'cost', position: 'first' });
    expect(second.saved.hidden).toEqual(['tag:client', 'tags']);
    // A hidden tag nobody carries any more stays hidden if it comes back.
    const without = apply(
      second.saved,
      { action: 'hide', column: 'tokens' },
      { tagNames: ['team'], hasPlatform: true },
    );
    expect(without.saved.hidden).toEqual(['tag:client', 'tags', 'tokens']);
  });

  it('refuses what cannot be done, with a sentence', () => {
    expect(error(null, { action: 'hide', column: 'tag:nope' })).toBe(
      'There is no column "tag:nope" in this list.',
    );
    expect(error(null, { action: 'hide', column: 'key' })).toBe('The "Key" column always shows.');
    expect(error(null, { action: 'rename', column: 'cost', label: 'x'.repeat(41) })).toBe(
      'A heading holds at most 40 characters.',
    );
    expect(error(null, { action: 'move', column: 'cost' })).toBe(
      'A move takes exactly one of "before", "after" and "position".',
    );
    expect(error(null, { action: 'move', column: 'cost', before: 'key', after: 'key' })).toContain(
      'exactly one',
    );
    expect(error(null, { action: 'move', column: 'cost', before: 'tag:nope' })).toBe(
      'There is no column "tag:nope" in this list.',
    );
  });
});
