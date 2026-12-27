import { describe, expect, it } from 'vitest';
import { LIST_VIEW_DEFINITIONS } from 'manifest-shared';
import {
  columnFilterName,
  defaultColumnLabel,
  keyFilterValues,
  keyMatchesFilters,
  platformLabel,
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
