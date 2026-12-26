/**
 * WP4.1 and WP4.3 at the service level: a platform filter keeps the Overview
 * on the daily rollup (current and previous window), and a tag group-by
 * returns at most 20 value series plus "__other__".
 */
import { AggregationService } from './aggregation.service';
import { TimeseriesQueriesService } from './timeseries-queries.service';

const rollupRows = [
  {
    agent_name: 'alpha',
    agent_platform: 'openclaw',
    day: '2026-12-10',
    request_count: '2',
    input_tokens: '10',
    output_tokens: '5',
    cost_usd: '1',
  },
  {
    agent_name: 'bravo',
    agent_platform: 'hermes',
    day: '2026-12-10',
    request_count: '3',
    input_tokens: '20',
    output_tokens: '10',
    cost_usd: '2',
  },
  {
    agent_name: 'charlie',
    agent_platform: null,
    day: '2026-12-10',
    request_count: '4',
    input_tokens: '40',
    output_tokens: '20',
    cost_usd: '4',
  },
];

const dailyRollup = () => ({
  supportsRange: jest.fn().mockReturnValue(true),
  getRangeRows: jest.fn().mockResolvedValue(rollupRows),
});

describe('a platform filter reads the daily rollup (WP4.1)', () => {
  it('Overview timeseries: keeps the keys of the filtered platforms only', async () => {
    const daily = dailyRollup();
    const turnRepo = { createQueryBuilder: jest.fn() };
    const service = new TimeseriesQueriesService(
      turnRepo as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      daily as never,
    );

    const result = await service.getTimeseries(
      '30d',
      'tenant-1',
      false,
      undefined,
      undefined,
      undefined,
      true,
      undefined,
      undefined,
      false,
      { '@platform': ['openclaw', 'hermes'] },
    );

    expect(result).toEqual({
      tokenUsage: [{ date: '2026-12-10', input_tokens: 30, output_tokens: 15 }],
      costUsage: [{ date: '2026-12-10', cost: 3 }],
      messageUsage: [{ date: '2026-12-10', count: 5 }],
    });
    expect(turnRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('previous-window trend: same rows, same platform rule', async () => {
    const daily = dailyRollup();
    const service = new AggregationService({} as never, undefined, daily as never);

    await expect(
      service.getPreviousWindowMetrics('30d', 'tenant-1', undefined, true, false, {
        '@platform': 'openclaw',
      }),
    ).resolves.toEqual({ tokens: 15, cost: 1, messages: 2 });
    expect(daily.getRangeRows).toHaveBeenCalledWith('tenant-1', '30d', {
      agentScope: undefined,
      previous: true,
      excludeDirect: false,
    });
  });
});

describe('a tag group-by is capped at 20 series (WP4.3)', () => {
  // 25 values of "user", one request each, bigger for higher indexes.
  const rows = Array.from({ length: 25 }, (_, i) => ({
    date: '2026-12-10',
    series_key: `v:u${String(i).padStart(2, '0')}`,
    agent_name: `key-${i}`,
    tokens: i + 1,
    messages: i + 1,
    cost: i + 1,
  }));

  function serviceWith(volumeRows: unknown[] = []) {
    const qb: Record<string, jest.Mock> = {};
    for (const method of [
      'select',
      'addSelect',
      'leftJoin',
      'setParameter',
      'where',
      'andWhere',
      'groupBy',
      'addGroupBy',
      'orderBy',
    ]) {
      qb[method] = jest.fn().mockReturnValue(qb);
    }
    qb['getRawMany'] = jest.fn().mockResolvedValue(rows);
    const volume = { getVolumeByAgentTimeseries: jest.fn().mockResolvedValue(volumeRows) };
    return new TimeseriesQueriesService(
      { createQueryBuilder: jest.fn(() => qb) } as never,
      {} as never,
      undefined,
      volume as never,
    );
  }

  const args = (groupTag: string | undefined) =>
    ['30d', 'tenant-1', false, undefined, undefined, undefined, undefined, { groupTag }] as const;

  it('folds the per-key token, request and cost charts', async () => {
    const service = serviceWith();
    for (const result of [
      await service.getPerAgentTimeseries(...args('user')),
      await service.getPerAgentMessageTimeseries(...args('user')),
      await service.getPerAgentCostTimeseries(...args('user')),
    ]) {
      expect(result.agents).toHaveLength(21);
      expect(result.agents).not.toContain('v:u00');
      expect(result.timeseries[0]).toMatchObject({ __other__: 1 + 2 + 3 + 4 + 5 });
    }
  });

  it('folds the usage chart, its request series included', async () => {
    const volumeRows = rows.map((row) => ({
      date: row.date,
      agent_name: row.series_key,
      messages: row.messages,
    }));
    const usage = await serviceWith(volumeRows).getAgentUsageTimeseries(...args('user'));
    for (const metric of [usage.tokenUsage, usage.messageUsage, usage.costUsage]) {
      expect(metric.agents).toHaveLength(21);
      expect(metric.agents.at(-1)).toBe('__other__');
    }
  });

  it('leaves the series of a key or platform group alone', async () => {
    const service = serviceWith();
    expect((await service.getPerAgentTimeseries(...args(undefined))).agents).toHaveLength(25);
    expect((await service.getPerAgentTimeseries(...args('@platform'))).agents).toHaveLength(25);
  });
});
