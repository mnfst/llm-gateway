import type { AgentUsageDailyRow } from './agent-usage-daily.service';
import {
  dailySeriesRows,
  keepRollupPlatforms,
  rollupServesFilters,
  rollupServesSeries,
} from './rollup-filters';

const row = (
  agent_name: string,
  agent_platform: string | null,
  day = '2026-12-10',
): AgentUsageDailyRow => ({
  agent_id: `id-${agent_name}`,
  agent_name,
  agent_platform,
  day,
  request_count: '2',
  input_tokens: '10',
  output_tokens: '5',
  cost_usd: '0.5',
  last_active_at: null,
});

describe('rollupServesFilters', () => {
  it('serves no filter and a platform filter, never a tag name', () => {
    expect(rollupServesFilters(undefined)).toBe(true);
    expect(rollupServesFilters({})).toBe(true);
    expect(rollupServesFilters({ '@platform': ['openclaw', 'hermes'] })).toBe(true);
    expect(rollupServesFilters({ team: 'growth' })).toBe(false);
    expect(rollupServesFilters({ '@platform': 'openclaw', team: 'growth' })).toBe(false);
  });
});

describe('rollupServesSeries', () => {
  it('also needs the group to be the key or the platform', () => {
    expect(rollupServesSeries({})).toBe(true);
    expect(rollupServesSeries({ groupTag: '@platform', tagFilters: { '@platform': 'x' } })).toBe(
      true,
    );
    expect(rollupServesSeries({ groupTag: 'team' })).toBe(false);
    expect(rollupServesSeries({ tagFilters: { team: 'growth' } })).toBe(false);
  });
});

describe('keepRollupPlatforms', () => {
  const rows = [row('a', 'openclaw'), row('b', 'hermes'), row('c', null)];

  it('keeps every row without a platform filter', () => {
    expect(keepRollupPlatforms(rows, undefined)).toBe(rows);
    expect(keepRollupPlatforms(rows, { team: 'growth' })).toBe(rows);
  });

  it('keeps the keys of the filtered platforms, never a key without one', () => {
    expect(keepRollupPlatforms(rows, { '@platform': 'openclaw' }).map((r) => r.agent_name)).toEqual(
      ['a'],
    );
    expect(
      keepRollupPlatforms(rows, { '@platform': ['hermes', 'openclaw'] }).map((r) => r.agent_name),
    ).toEqual(['a', 'b']);
  });
});

describe('dailySeriesRows', () => {
  const rows = [
    row('a', 'openclaw'),
    row('b', 'openclaw'),
    row('c', null),
    row('a', 'openclaw', '2026-12-11'),
  ];

  it('keys by key name and adds up one day of one key', () => {
    expect(dailySeriesRows(rows, {})).toEqual([
      { date: '2026-12-10', agent_name: 'a', tokens: 15, messages: 2, cost: 0.5 },
      { date: '2026-12-10', agent_name: 'b', tokens: 15, messages: 2, cost: 0.5 },
      { date: '2026-12-10', agent_name: 'c', tokens: 15, messages: 2, cost: 0.5 },
      { date: '2026-12-11', agent_name: 'a', tokens: 15, messages: 2, cost: 0.5 },
    ]);
  });

  it('keys by platform, __none__ for a key without one, inside the platform filter', () => {
    expect(dailySeriesRows(rows, { groupTag: '@platform' })).toEqual([
      { date: '2026-12-10', agent_name: 'v:openclaw', tokens: 30, messages: 4, cost: 1 },
      { date: '2026-12-10', agent_name: '__none__', tokens: 15, messages: 2, cost: 0.5 },
      { date: '2026-12-11', agent_name: 'v:openclaw', tokens: 15, messages: 2, cost: 0.5 },
    ]);
    expect(
      dailySeriesRows(rows, { groupTag: '@platform', tagFilters: { '@platform': 'hermes' } }),
    ).toEqual([]);
  });
});
