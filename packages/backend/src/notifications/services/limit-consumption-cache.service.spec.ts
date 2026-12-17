import {
  CONSUMPTION_BASE_LAG_MS,
  CONSUMPTION_BASE_TTL_MS,
  LimitConsumptionCacheService,
} from './limit-consumption-cache.service';
import type { NotificationRulesService } from './notification-rules.service';
import type { LimitTarget } from '../limit-target';

const TENANT = 'tenant-1';
const KEY: LimitTarget = { type: 'agent', agentName: 'web' };
const TAG: LimitTarget = { type: 'tag', tagName: 'env', tagValue: 'prod' };

// 2026-03-04 14:25:00 local: a month started long before the 15-minute lag.
const NOW = new Date(2026, 2, 4, 14, 25, 0);
const MONTH_START = '2026-03-01 00:00:00';
const WATERMARK = '2026-03-04 14:10:00';
const at = (h: number, m: number, s = 0) =>
  `2026-03-04 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

describe('LimitConsumptionCacheService', () => {
  let getConsumption: jest.Mock;
  let getTagConsumption: jest.Mock;
  let cache: LimitConsumptionCacheService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    // The base (period start up to the watermark) sums 100, every delta 5.
    getConsumption = jest
      .fn()
      .mockImplementation(async (_t, _a, _m, start: string) => (start === MONTH_START ? 100 : 5));
    getTagConsumption = jest.fn().mockResolvedValue(7);
    cache = new LimitConsumptionCacheService({
      getConsumption,
      getTagConsumption,
    } as unknown as NotificationRulesService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs the base up to a watermark 15 minutes back, then the delta up to now', async () => {
    expect(CONSUMPTION_BASE_LAG_MS).toBe(15 * 60_000);
    const total = await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));

    expect(total).toBe(105);
    expect(getConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'cost', MONTH_START, WATERMARK],
      [TENANT, 'web', 'cost', WATERMARK, at(14, 25)],
    ]);
  });

  it('runs only the delta on the next check, and sees new spend at once', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    getConsumption.mockClear();
    getConsumption.mockResolvedValue(30);

    jest.setSystemTime(new Date(2026, 2, 4, 14, 26, 0));
    const total = await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 26));

    expect(total).toBe(130);
    expect(getConsumption.mock.calls).toEqual([[TENANT, 'web', 'cost', WATERMARK, at(14, 26)]]);
  });

  it('rebuilds the base once it is 15 minutes old', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    getConsumption.mockClear();

    jest.advanceTimersByTime(CONSUMPTION_BASE_TTL_MS);
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 40));

    expect(getConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'cost', MONTH_START, at(14, 25)],
      [TENANT, 'web', 'cost', at(14, 25), at(14, 40)],
    ]);
  });

  it('builds a separate base for a new period start, metric or target', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    await cache.read(TENANT, KEY, 'cost', '2026-03-02 00:00:00', at(14, 25));
    await cache.read(TENANT, KEY, 'tokens', MONTH_START, at(14, 25));
    expect(getConsumption).toHaveBeenCalledTimes(6);

    const tag = await cache.read(TENANT, TAG, 'cost', MONTH_START, at(14, 25));
    expect(tag).toBe(14);
    expect(getTagConsumption.mock.calls).toEqual([
      [TENANT, 'env', 'prod', 'cost', MONTH_START, WATERMARK],
      [TENANT, 'env', 'prod', 'cost', WATERMARK, at(14, 25)],
    ]);
  });

  it('runs one query when the period is younger than the lag', async () => {
    // 14:05, in an hourly period that opened at 14:00.
    jest.setSystemTime(new Date(2026, 2, 4, 14, 5, 0));
    const hourStart = at(14, 0);
    const total = await cache.read(TENANT, KEY, 'tokens', hourStart, at(14, 5));
    expect(total).toBe(5);
    expect(getConsumption.mock.calls).toEqual([[TENANT, 'web', 'tokens', hourStart, at(14, 5)]]);

    // The empty base is reused too: the next check is one query again.
    await cache.read(TENANT, KEY, 'tokens', hourStart, at(14, 6));
    expect(getConsumption).toHaveBeenCalledTimes(2);
  });

  it('shares one base query between concurrent first checks', async () => {
    const totals = await Promise.all(
      Array.from({ length: 10 }, () => cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25))),
    );
    expect(totals).toEqual(Array(10).fill(105));
    const baseCalls = getConsumption.mock.calls.filter((c) => c[3] === MONTH_START);
    expect(baseCalls).toHaveLength(1);
    expect(getConsumption).toHaveBeenCalledTimes(11);
  });

  it('does not keep a base whose query failed', async () => {
    getConsumption.mockRejectedValueOnce(new Error('db down'));
    await expect(cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25))).rejects.toThrow(
      'db down',
    );

    getConsumption.mockClear();
    expect(await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25))).toBe(105);
    expect(getConsumption).toHaveBeenCalledTimes(2);
  });

  it('leaves a newer base alone when an older failed build settles', async () => {
    let failOld!: (err: Error) => void;
    getConsumption.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (failOld = reject)),
    );
    const first = cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));

    // The first base expires while its query hangs; a second check builds a new one.
    jest.advanceTimersByTime(CONSUMPTION_BASE_TTL_MS);
    expect(await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 40))).toBe(105);
    failOld(new Error('late failure'));
    await expect(first).rejects.toThrow('late failure');

    getConsumption.mockClear();
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 41));
    expect(getConsumption).toHaveBeenCalledTimes(1);
  });
});
