import { describe, expect, it } from 'vitest';
import { LIST_VIEW_DEFINITIONS, resolveListView } from 'manifest-shared';
import {
  columnChoices,
  columnFilterName,
  columnTagNames,
  defaultColumnLabel,
  keyFilterValues,
  keyMatchesFilters,
  platformLabel,
  restTags,
  splitFilters,
  tagColumnId,
  tagNameOfColumn,
  tagNamesOf,
} from '../../src/services/list-view-model.js';

const KEYS = LIST_VIEW_DEFINITIONS.keys;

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
    expect(defaultColumnLabel('platform', KEYS)).toBe('Platform');
    expect(defaultColumnLabel('tag:team', KEYS)).toBe('team');
    expect(defaultColumnLabel('cost', KEYS)).toBe('Cost');
  });

  it('labels a platform by its name when it is a known one', () => {
    expect(platformLabel('openclaw')).toBe('OpenClaw');
    expect(platformLabel('my-tool')).toBe('my-tool');
  });

  it('collects the tag names of the keys, with the extra ones, each once', () => {
    const keys = [{ tags: { team: 'a', user: 'x' } }, { tags: { team: 'b' } }, { tags: null }, {}];
    expect(tagNamesOf(keys)).toEqual(['team', 'user']);
    expect(tagNamesOf(keys, ['client', 'team'])).toEqual(['team', 'user', 'client']);
  });
});

describe('columns of a view', () => {
  const view = [{ id: 'key' }, { id: 'tag:team' }, { id: 'tags' }, { id: 'cost' }];

  it('lists the tag names that have a column and leaves the others to the Tags column', () => {
    expect(columnTagNames(view)).toEqual(['team']);
    expect(restTags({ team: 'a', user: 'x' }, view)).toEqual({ user: 'x' });
    expect(restTags(null, view)).toEqual({});
  });

  it('lists every column the list can show: the visible ones, then the hidden ones', () => {
    const resolved = resolveListView(
      KEYS,
      { tagNames: ['team', 'client'], hasPlatform: false },
      {
        columns: [{ id: 'key' }, { id: 'tag:team', label: 'Team' }],
        hidden: ['tag:client', 'tags'],
      },
    );
    const choices = columnChoices(resolved, KEYS);
    expect(choices.slice(0, 2)).toEqual([
      { id: 'key', label: 'Key', visible: true, locked: true },
      { id: 'tag:team', label: 'Team', visible: true, locked: false },
    ]);
    expect(choices.filter((choice) => !choice.visible)).toEqual(
      expect.arrayContaining([
        { id: 'tag:client', label: 'client', visible: false, locked: false },
        { id: 'tags', label: 'Tags', visible: false, locked: false },
      ]),
    );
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
