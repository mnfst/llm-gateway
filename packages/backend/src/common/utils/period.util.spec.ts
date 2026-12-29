import { computePeriodBoundaries } from './period.util';

// Parse a local-time `YYYY-MM-DD HH:MM:SS` string (no tz suffix) back into a
// Date using the same local-timezone interpretation the formatter used.
const parseLocal = (s: string) => new Date(s.replace(' ', 'T'));

describe('computePeriodBoundaries', () => {
  it('unknown period: follows the hour window like an hour', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 2, 2, 14, 25, 0));
    expect(computePeriodBoundaries('unknown', 'current')).toEqual(
      computePeriodBoundaries('hour', 'current'),
    );
    expect(computePeriodBoundaries('unknown', 'previous').periodStart).toBe('2026-03-02 13:00:00');
    jest.useRealTimers();
  });

  // Regression: the boundaries must be expressed in the process's LOCAL
  // timezone, not UTC. `agent_messages.timestamp` rows are stored as local-time
  // `timestamp without time zone`, so a UTC `periodEnd` (the old code formatted
  // via toISOString) sits behind the stored rows by the process TZ offset and
  // the consumption SUM silently reads ~0 — meaning token/cost limits never
  // trip. We assert that periodEnd, interpreted as a local-time string,
  // round-trips back to the real instant. With the old UTC formatting this only
  // holds when the host TZ is UTC; on any other zone (every broken real-world
  // deployment, and this CI host when run under TZ!=UTC) it fails.
  it('formats periodEnd in local wall-clock so it round-trips to the real instant', () => {
    const instant = new Date('2026-06-10T11:16:00.000Z');
    jest.useFakeTimers().setSystemTime(instant);

    const { periodEnd } = computePeriodBoundaries('day', 'current');
    expect(parseLocal(periodEnd).getTime()).toBe(instant.getTime());

    jest.useRealTimers();
  });
});

describe('computePeriodBoundaries periodResetAt', () => {
  // Wednesday 2026-03-04 14:25 local.
  const reset = (period: string, window: 'current' | 'previous' = 'current') => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 2, 4, 14, 25, 0));
    const { periodResetAt } = computePeriodBoundaries(period, window);
    jest.useRealTimers();
    return periodResetAt;
  };

  it('hour: the top of the next hour, or of this hour for the previous window', () => {
    expect(reset('hour')).toBe('2026-03-04 15:00:00');
    expect(reset('hour', 'previous')).toBe('2026-03-04 14:00:00');
    expect(reset('unknown')).toBe('2026-03-04 15:00:00');
  });

  it('day: the next local midnight', () => {
    expect(reset('day')).toBe('2026-03-05 00:00:00');
  });

  it('previous hour read late: ends at the top of this hour, not now', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 2, 4, 14, 40, 0));
    try {
      expect(computePeriodBoundaries('hour', 'previous')).toEqual({
        periodStart: '2026-03-04 13:00:00',
        periodEnd: '2026-03-04 14:00:00',
        periodResetAt: '2026-03-04 14:00:00',
      });
      expect(computePeriodBoundaries('hour', 'current').periodEnd).toBe('2026-03-04 14:40:00');
    } finally {
      jest.useRealTimers();
    }
  });

  // Monday 2026-06-01 is the first day of a week and of a month.
  it.each([
    ['day', '2026-05-31 00:00:00'],
    ['week', '2026-05-25 00:00:00'],
    ['month', '2026-05-01 00:00:00'],
  ])('%s, previous window: the first hour still reads the one that ended', (period, start) => {
    const previousAt = (hour: number, minute: number) => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 5, 1, hour, minute, 0));
      try {
        return computePeriodBoundaries(period, 'previous');
      } finally {
        jest.useRealTimers();
      }
    };
    const ended = {
      periodStart: start,
      periodEnd: '2026-06-01 00:00:00',
      periodResetAt: '2026-06-01 00:00:00',
    };
    expect(previousAt(0, 0)).toEqual(ended);
    expect(previousAt(0, 59)).toEqual(ended);
    expect(previousAt(1, 0)).toMatchObject({
      periodStart: '2026-06-01 00:00:00',
      periodEnd: '2026-06-01 01:00:00',
    });
  });

  it('week: the next Monday at local midnight', () => {
    expect(reset('week')).toBe('2026-03-09 00:00:00');
  });

  it('week on a Monday: a full week later', () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 2, 2, 12, 0, 0));
    const { periodStart, periodResetAt } = computePeriodBoundaries('week', 'current');
    jest.useRealTimers();
    expect(periodStart).toBe('2026-03-02 00:00:00');
    expect(periodResetAt).toBe('2026-03-09 00:00:00');
  });

  it('month: the first of the next month, across a year end', () => {
    expect(reset('month')).toBe('2026-04-01 00:00:00');
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 23, 59, 0));
    const { periodResetAt } = computePeriodBoundaries('month', 'current');
    jest.useRealTimers();
    expect(periodResetAt).toBe('2027-01-01 00:00:00');
  });
});
