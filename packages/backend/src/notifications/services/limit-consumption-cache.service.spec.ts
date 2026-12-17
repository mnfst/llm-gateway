import {
  CONSUMPTION_BASE_LAG_MS,
  CONSUMPTION_BASE_TTL_MS,
  LimitConsumptionCacheService,
  consumptionWatermark,
} from './limit-consumption-cache.service';
import type { LimitConsumptionQueries } from './limit-consumption-queries';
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
  let resolveKeyId: jest.Mock;
  let getKeyConsumption: jest.Mock;
  let getTagConsumption: jest.Mock;
  let cache: LimitConsumptionCacheService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    // The base (period start up to the watermark) sums 100, every delta 5.
    getKeyConsumption = jest
      .fn()
      .mockImplementation(async (_t, _a, _id, _m, start: string) =>
        start === MONTH_START ? 100 : 5,
      );
    getTagConsumption = jest.fn().mockResolvedValue(7);
    resolveKeyId = jest.fn().mockResolvedValue('key-1');
    cache = new LimitConsumptionCacheService({
      resolveKeyId,
      getKeyConsumption,
      getTagConsumption,
    } as unknown as LimitConsumptionQueries);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs the base up to a watermark 15 minutes back, then the delta up to now', async () => {
    expect(CONSUMPTION_BASE_LAG_MS).toBe(15 * 60_000);
    const total = await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));

    expect(total).toBe(105);
    expect(getKeyConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'key-1', 'cost', MONTH_START, WATERMARK],
      [TENANT, 'web', 'key-1', 'cost', WATERMARK, at(14, 25)],
    ]);
  });

  it('runs only the delta on the next check, and sees new spend at once', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    getKeyConsumption.mockClear();
    getKeyConsumption.mockResolvedValue(30);

    jest.setSystemTime(new Date(2026, 2, 4, 14, 26, 0));
    const total = await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 26));

    expect(total).toBe(130);
    expect(getKeyConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'key-1', 'cost', WATERMARK, at(14, 26)],
    ]);
  });

  it('rebuilds the base once it is 15 minutes old', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    getKeyConsumption.mockClear();

    jest.advanceTimersByTime(CONSUMPTION_BASE_TTL_MS);
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 40));

    expect(getKeyConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'key-1', 'cost', MONTH_START, at(14, 25)],
      [TENANT, 'web', 'key-1', 'cost', at(14, 25), at(14, 40)],
    ]);
  });

  it('builds a separate base for a new period start, metric or target', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    await cache.read(TENANT, KEY, 'cost', '2026-03-02 00:00:00', at(14, 25));
    await cache.read(TENANT, KEY, 'tokens', MONTH_START, at(14, 25));
    expect(getKeyConsumption).toHaveBeenCalledTimes(6);

    const tag = await cache.read(TENANT, TAG, 'cost', MONTH_START, at(14, 25));
    expect(tag).toBe(14);
    expect(getTagConsumption.mock.calls).toEqual([
      [TENANT, 'env', 'prod', 'cost', MONTH_START, WATERMARK],
      [TENANT, 'env', 'prod', 'cost', WATERMARK, at(14, 25)],
    ]);
  });

  it('resolves the key id on every check, cached base or not', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 26));
    expect(resolveKeyId).toHaveBeenCalledTimes(2);
    expect(resolveKeyId).toHaveBeenCalledWith(TENANT, 'web');
  });

  it('runs one query when the period is younger than the lag', async () => {
    // 14:05, in an hourly period that opened at 14:00.
    jest.setSystemTime(new Date(2026, 2, 4, 14, 5, 0));
    const hourStart = at(14, 0);
    const total = await cache.read(TENANT, KEY, 'tokens', hourStart, at(14, 5));
    expect(total).toBe(5);
    expect(getKeyConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'key-1', 'tokens', hourStart, at(14, 5)],
    ]);

    // The empty base is reused too: the next check is one query again.
    await cache.read(TENANT, KEY, 'tokens', hourStart, at(14, 6));
    expect(getKeyConsumption).toHaveBeenCalledTimes(2);
  });

  it('shares one base query between concurrent first checks', async () => {
    const totals = await Promise.all(
      Array.from({ length: 10 }, () => cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25))),
    );
    expect(totals).toEqual(Array(10).fill(105));
    const baseCalls = getKeyConsumption.mock.calls.filter((c) => c[4] === MONTH_START);
    expect(baseCalls).toHaveLength(1);
    expect(getKeyConsumption).toHaveBeenCalledTimes(11);
  });

  it('does not keep a base whose query failed', async () => {
    getKeyConsumption.mockRejectedValueOnce(new Error('db down'));
    await expect(cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25))).rejects.toThrow(
      'db down',
    );

    getKeyConsumption.mockClear();
    expect(await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25))).toBe(105);
    expect(getKeyConsumption).toHaveBeenCalledTimes(2);
  });

  it('leaves a newer base alone when an older failed build settles', async () => {
    let failOld!: (err: Error) => void;
    getKeyConsumption.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (failOld = reject)),
    );
    const first = cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    // Let the key lookup resolve and the base query start.
    while (!failOld) await Promise.resolve();

    // The first base expires while its query hangs; a second check builds a new one.
    jest.advanceTimersByTime(CONSUMPTION_BASE_TTL_MS);
    expect(await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 40))).toBe(105);
    failOld(new Error('late failure'));
    await expect(first).rejects.toThrow('late failure');

    getKeyConsumption.mockClear();
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 41));
    expect(getKeyConsumption).toHaveBeenCalledTimes(1);
  });

  it('starts a new base when the name now belongs to another key', async () => {
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    getKeyConsumption.mockClear();

    // "web" was deleted and re-created: its old spend must not count against the new key.
    resolveKeyId.mockResolvedValue('key-2');
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 26));
    expect(getKeyConsumption.mock.calls).toEqual([
      [TENANT, 'web', 'key-2', 'cost', MONTH_START, WATERMARK],
      [TENANT, 'web', 'key-2', 'cost', WATERMARK, at(14, 26)],
    ]);
  });

  it('counts only the unattributed rows of a name no live key carries', async () => {
    resolveKeyId.mockResolvedValue(null);
    await cache.read(TENANT, KEY, 'cost', MONTH_START, at(14, 25));
    expect(getKeyConsumption.mock.calls[0]).toEqual([
      TENANT,
      'web',
      null,
      'cost',
      MONTH_START,
      WATERMARK,
    ]);
  });
});

describe('consumptionWatermark', () => {
  const nowMs = new Date(2026, 2, 4, 14, 25, 0).getTime();

  it('is 15 minutes before now, and never before the period start', () => {
    expect(consumptionWatermark('2026-03-01 00:00:00', nowMs)).toBe('2026-03-04 14:10:00');
    expect(consumptionWatermark('2026-03-04 14:00:00', new Date(2026, 2, 4, 14, 5).getTime())).toBe(
      '2026-03-04 14:00:00',
    );
  });

  it('never reads later than now when the local clock goes back (fall-back night)', () => {
    // 02:05 on the second pass of the repeated hour: 15 minutes earlier read 02:50.
    const local = (d: Date) =>
      d.getTime() === nowMs ? '2026-10-25 02:05:00' : '2026-10-25 02:50:00';
    expect(consumptionWatermark('2026-10-01 00:00:00', nowMs, local)).toBe('2026-10-25 02:05:00');
  });
});
