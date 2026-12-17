import { describe, it, expect } from 'vitest';
import { MAX_TAG_FILTERS, MAX_TAG_FILTER_VALUES, PLATFORM_FILTER_KEY } from 'manifest-shared';
import {
  filterNameLabel,
  filterNames,
  filterValueLabel,
  filterValues,
  pickedValues,
  platformsOfKeys,
  toggleValue,
  totalPicked,
  triggerLabel,
  valueDisabled,
  withValues,
} from '../../src/services/tag-filter-model';

const options = [
  { name: 'team', values: ['growth', 'data'] },
  { name: 'project', values: ['website'] },
];

describe('tag-filter-model', () => {
  it('reads the picked values of a name, whatever their shape', () => {
    expect(pickedValues({ team: 'growth' }, 'team')).toEqual(['growth']);
    expect(pickedValues({ team: ['a', 'b'] }, 'team')).toEqual(['a', 'b']);
    expect(pickedValues({}, 'team')).toEqual([]);
    expect(totalPicked({ team: ['a', 'b'], [PLATFORM_FILTER_KEY]: 'codex' })).toBe(3);
  });

  it('labels the Platform filter and its values by their display names', () => {
    expect(filterNameLabel(PLATFORM_FILTER_KEY)).toBe('Platform');
    expect(filterNameLabel('team')).toBe('team');
    expect(filterValueLabel(PLATFORM_FILTER_KEY, 'openclaw')).toBe('OpenClaw');
    expect(filterValueLabel(PLATFORM_FILTER_KEY, 'retired')).toBe('retired');
    expect(filterValueLabel(PLATFORM_FILTER_KEY, 'toString')).toBe('toString');
    expect(filterValueLabel('tool', 'openclaw')).toBe('openclaw');
  });

  it('lists Platform first, then the tag names, then names only the URL filters on', () => {
    expect(filterNames({ options, platforms: ['codex'] }, {})).toEqual([
      PLATFORM_FILTER_KEY,
      'team',
      'project',
    ]);
    expect(filterNames({ options }, {})).toEqual(['team', 'project']);
    expect(filterNames({ options, platforms: [] }, { [PLATFORM_FILTER_KEY]: 'codex' })).toEqual([
      PLATFORM_FILTER_KEY,
      'team',
      'project',
    ]);
    expect(filterNames({ options: [] }, { zeta: 'a', alpha: 'b' })).toEqual(['alpha', 'zeta']);
  });

  it('lists the values of a name, plus picked values no longer offered', () => {
    expect(filterValues({ options }, {}, 'team')).toEqual(['growth', 'data']);
    expect(filterValues({ options }, { team: 'gone' }, 'team')).toEqual(['growth', 'data', 'gone']);
    expect(filterValues({ options }, {}, 'missing')).toEqual([]);
    expect(filterValues({ options, platforms: ['codex'] }, {}, PLATFORM_FILTER_KEY)).toEqual([
      'codex',
    ]);
    expect(
      filterValues({ options }, { [PLATFORM_FILTER_KEY]: 'hermes' }, PLATFORM_FILTER_KEY),
    ).toEqual(['hermes']);
  });

  it('sets, toggles and removes values', () => {
    expect(withValues({ team: 'a' }, 'team', [])).toEqual({});
    expect(withValues({}, 'team', ['a'])).toEqual({ team: 'a' });
    expect(withValues({}, 'team', ['a', 'b'])).toEqual({ team: ['a', 'b'] });
    expect(toggleValue({ team: 'a' }, 'team', 'b')).toEqual({ team: ['a', 'b'] });
    expect(toggleValue({ team: ['a', 'b'] }, 'team', 'a')).toEqual({ team: 'b' });
  });

  it('disables a value past the per-name cap or a new name past the filter cap', () => {
    const many = Array.from({ length: MAX_TAG_FILTER_VALUES }, (_, i) => `v${i}`);
    expect(valueDisabled({ run: many }, 'run', 'v0')).toBe(false);
    expect(valueDisabled({ run: many }, 'run', 'new')).toBe(true);
    const full = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS }, (_, i) => [`n${i}`, 'x']),
    );
    expect(valueDisabled(full, 'other', 'a')).toBe(true);
    expect(valueDisabled(full, 'n0', 'y')).toBe(false);
    expect(valueDisabled({}, 'team', 'a')).toBe(false);
  });

  it('does not count the platform toward the names cap, nor cap the platform by it', () => {
    const names = Object.fromEntries(
      Array.from({ length: MAX_TAG_FILTERS - 1 }, (_, i) => [`n${i}`, 'x']),
    );
    expect(valueDisabled({ ...names, [PLATFORM_FILTER_KEY]: 'codex' }, 'other', 'a')).toBe(false);
    const full = { ...names, last: 'x' };
    expect(valueDisabled(full, PLATFORM_FILTER_KEY, 'codex')).toBe(false);
  });

  it('summarizes the filter on the trigger', () => {
    expect(triggerLabel({})).toBe('Tags');
    expect(triggerLabel({ team: 'growth' })).toBe('team: growth');
    expect(triggerLabel({ [PLATFORM_FILTER_KEY]: 'codex' })).toBe('Platform: Codex');
    expect(triggerLabel({ team: ['a', 'b'] })).toBe('Tags: 2 selected');
  });

  it("lists the keys' distinct platforms in the order platforms are listed", () => {
    expect(
      platformsOfKeys([
        { agent_platform: 'hermes' },
        { agent_platform: 'openclaw' },
        { agent_platform: 'hermes' },
        { agent_platform: null },
        {},
        { agent_platform: 'retired' },
      ]),
    ).toEqual(['openclaw', 'hermes']);
    expect(platformsOfKeys(null)).toEqual([]);
    expect(platformsOfKeys(undefined)).toEqual([]);
  });
});
