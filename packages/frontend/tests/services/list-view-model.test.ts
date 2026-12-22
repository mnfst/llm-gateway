import { describe, expect, it } from 'vitest';
import {
  columnChoices,
  columnFilterName,
  columnTagNames,
  defaultColumnLabel,
  defaultTagNames,
  defaultView,
  hideColumn,
  keyFilterValues,
  keyMatchesFilters,
  moveColumn,
  moveColumnTo,
  platformLabel,
  renameColumn,
  resolveView,
  restTags,
  showColumn,
  splitFilters,
  tagColumnId,
  tagNameOfColumn,
  tagUsage,
  type ListColumns,
} from '../../src/services/list-view-model.js';

const LIST: ListColumns = {
  base: ['key', 'tags', 'cost'],
  labels: { key: 'Key', tags: 'Tags', cost: 'Cost' },
  locked: ['key'],
};
const ids = (view: Array<{ id: string }>) => view.map((column) => column.id);

describe('column ids', () => {
  it('builds and reads a tag column id', () => {
    expect(tagColumnId('team')).toBe('tag:team');
    expect(tagNameOfColumn('tag:team')).toBe('team');
    expect(tagNameOfColumn('cost')).toBeNull();
  });

  it('names the filter a column filters on', () => {
    expect(columnFilterName('tag:team')).toBe('team');
    expect(columnFilterName('platform')).toBe('@platform');
    expect(columnFilterName('cost')).toBeNull();
  });

  it('labels a column until it is renamed', () => {
    expect(defaultColumnLabel('platform', LIST)).toBe('Platform');
    expect(defaultColumnLabel('tag:team', LIST)).toBe('team');
    expect(defaultColumnLabel('cost', LIST)).toBe('Cost');
    expect(defaultColumnLabel('gone', LIST)).toBe('gone');
  });

  it('labels a platform by its name when it is a known one', () => {
    expect(platformLabel('openclaw')).toBe('OpenClaw');
    expect(platformLabel('my-tool')).toBe('my-tool');
  });
});

describe('default view', () => {
  const keys = [
    { tags: { team: 'a', user: 'x' } },
    { tags: { team: 'b', user: 'y', project: 'p' } },
    { tags: { team: 'c' } },
    { tags: null },
    {},
  ];

  it('counts the keys that carry each tag name', () => {
    expect([...tagUsage(keys)]).toEqual([
      ['team', 3],
      ['user', 2],
      ['project', 1],
    ]);
  });

  it('gives a column to the names at least two keys carry, the most used first', () => {
    expect(defaultTagNames(tagUsage(keys))).toEqual(['team', 'user']);
  });

  it('breaks a tie by name and stops at four names', () => {
    const usage = new Map([
      ['e', 2],
      ['d', 2],
      ['c', 2],
      ['b', 2],
      ['a', 2],
    ]);
    expect(defaultTagNames(usage)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('places the platform and the tag columns right before the Tags column', () => {
    expect(ids(defaultView(LIST, ['team'], true))).toEqual([
      'key',
      'platform',
      'tag:team',
      'tags',
      'cost',
    ]);
    expect(ids(defaultView(LIST, [], false))).toEqual(['key', 'tags', 'cost']);
  });

  it('appends them when the list has no Tags column', () => {
    const list = { ...LIST, base: ['key', 'cost'] };
    expect(ids(defaultView(list, ['team'], false))).toEqual(['key', 'cost', 'tag:team']);
  });
});

describe('resolveView', () => {
  const fallback = [{ id: 'key' }, { id: 'tags' }];

  it('shows the default columns until a view is saved', () => {
    expect(resolveView(null, fallback, LIST)).toBe(fallback);
    expect(resolveView(undefined, fallback, LIST)).toBe(fallback);
  });

  it('skips a saved column the list no longer has and keeps tag and platform ones', () => {
    const saved = [
      { id: 'key' },
      { id: 'gone' },
      { id: 'tag:team', label: 'Team' },
      { id: 'platform' },
    ];
    expect(resolveView(saved, fallback, LIST)).toEqual([
      { id: 'key' },
      { id: 'tag:team', label: 'Team' },
      { id: 'platform' },
    ]);
  });

  it('brings back a locked column a saved view lacks', () => {
    expect(ids(resolveView([{ id: 'cost' }], fallback, LIST))).toEqual(['key', 'cost']);
  });
});

describe('arranging columns', () => {
  const view = [{ id: 'key' }, { id: 'tag:team' }, { id: 'tags' }, { id: 'cost' }];

  it('lists the tag names that have a column and leaves the others to the Tags column', () => {
    expect(columnTagNames(view)).toEqual(['team']);
    expect(restTags({ team: 'a', user: 'x' }, view)).toEqual({ user: 'x' });
    expect(restTags(null, view)).toEqual({});
  });

  it('moves a column one place and ignores a move off either end', () => {
    expect(ids(moveColumn(view, 'tag:team', 1))).toEqual(['key', 'tags', 'tag:team', 'cost']);
    expect(ids(moveColumn(view, 'tag:team', -1))).toEqual(['tag:team', 'key', 'tags', 'cost']);
    expect(moveColumn(view, 'key', -1)).toBe(view);
    expect(moveColumn(view, 'cost', 1)).toBe(view);
    expect(moveColumn(view, 'gone', 1)).toBe(view);
  });

  it('moves a column to the place another one holds', () => {
    expect(ids(moveColumnTo(view, 'cost', 'tag:team'))).toEqual([
      'key',
      'cost',
      'tag:team',
      'tags',
    ]);
    expect(ids(moveColumnTo(view, 'key', 'tags'))).toEqual(['tag:team', 'tags', 'key', 'cost']);
    expect(moveColumnTo(view, 'cost', 'cost')).toBe(view);
    expect(moveColumnTo(view, 'gone', 'cost')).toBe(view);
    expect(moveColumnTo(view, 'cost', 'gone')).toBe(view);
  });

  it('hides a column', () => {
    expect(ids(hideColumn(view, 'cost'))).toEqual(['key', 'tag:team', 'tags']);
  });

  it('shows a tag or platform column before the Tags column and a built-in one last', () => {
    expect(ids(showColumn(view, 'tag:user'))).toEqual([
      'key',
      'tag:team',
      'tag:user',
      'tags',
      'cost',
    ]);
    expect(ids(showColumn(view, 'platform'))).toEqual([
      'key',
      'tag:team',
      'platform',
      'tags',
      'cost',
    ]);
    expect(ids(showColumn(hideColumn(view, 'cost'), 'cost'))).toEqual([
      'key',
      'tag:team',
      'tags',
      'cost',
    ]);
    expect(ids(showColumn(hideColumn(view, 'tags'), 'tag:user'))).toEqual([
      'key',
      'tag:team',
      'cost',
      'tag:user',
    ]);
    expect(showColumn(view, 'cost')).toBe(view);
  });

  it('renames a column, and a blank name restores the default heading', () => {
    const renamed = renameColumn(view, 'tag:team', '  Team ');
    expect(renamed[1]).toEqual({ id: 'tag:team', label: 'Team' });
    expect(renamed[0]).toBe(view[0]);
    expect(renameColumn(renamed, 'tag:team', '  ')[1]).toEqual({ id: 'tag:team' });
    // The same heading, or a column the view does not hold: the same view.
    expect(renameColumn(renamed, 'tag:team', ' Team')).toBe(renamed);
    expect(renameColumn(view, 'tag:team', '')).toBe(view);
    expect(renameColumn(view, 'tag:nope', 'X')).toBe(view);
  });

  it('lists every column the list can show: the visible ones, then the hidden ones', () => {
    const shown = [{ id: 'key' }, { id: 'tag:team', label: 'Team' }];
    expect(columnChoices(shown, LIST, ['user', 'team', 'client'], true)).toEqual([
      { id: 'key', label: 'Key', visible: true, locked: true },
      { id: 'tag:team', label: 'Team', visible: true, locked: false },
      { id: 'tags', label: 'Tags', visible: false, locked: false },
      { id: 'cost', label: 'Cost', visible: false, locked: false },
      { id: 'platform', label: 'Platform', visible: false, locked: false },
      { id: 'tag:client', label: 'client', visible: false, locked: false },
      { id: 'tag:user', label: 'user', visible: false, locked: false },
    ]);
    expect(ids(columnChoices(shown, LIST, [], false))).toEqual(['key', 'tag:team', 'tags', 'cost']);
  });
});

describe('filters', () => {
  const view = [{ id: 'key' }, { id: 'platform' }, { id: 'tag:team' }];
  const keys = [
    { tags: { team: 'growth', user: 'seb' }, agent_platform: 'openclaw' },
    { tags: { team: 'content' }, agent_platform: 'hermes' },
    { tags: { team: 'content' }, agent_platform: null },
    {},
  ];

  it('cuts a filter into the names a column filters on and the rest', () => {
    expect(splitFilters({ team: 'a', user: ['x', 'y'], '@platform': 'hermes' }, view)).toEqual({
      column: { team: 'a', '@platform': 'hermes' },
      rest: { user: ['x', 'y'] },
    });
  });

  it('passes a key that carries one of the picked values of every name', () => {
    expect(keyMatchesFilters(keys[0]!, {})).toBe(true);
    expect(keyMatchesFilters(keys[0]!, { team: 'growth' })).toBe(true);
    expect(
      keyMatchesFilters(keys[0]!, { team: ['content', 'growth'], '@platform': 'openclaw' }),
    ).toBe(true);
    expect(keyMatchesFilters(keys[0]!, { team: 'growth', '@platform': 'hermes' })).toBe(false);
    expect(keyMatchesFilters(keys[2]!, { '@platform': 'hermes' })).toBe(false);
    expect(keyMatchesFilters(keys[3]!, { team: 'growth' })).toBe(false);
  });

  it('lists the values the keys carry for a name, sorted', () => {
    expect(keyFilterValues(keys, 'team')).toEqual(['content', 'growth']);
    expect(keyFilterValues(keys, '@platform')).toEqual(['hermes', 'openclaw']);
    expect(keyFilterValues(keys, 'client')).toEqual([]);
  });
});
