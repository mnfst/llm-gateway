import {
  rangeToInterval,
  rangeToPreviousInterval,
  isHourlyRange,
  rangeStartDay,
  rangeCutoff,
  rangePreviousCutoff,
} from './range.util';

describe('rangeToInterval', () => {
  it.each([
    ['1h', '1 hour'],
    ['6h', '6 hours'],
    ['24h', '24 hours'],
    ['7d', '7 days'],
    ['30d', '30 days'],
    ['90d', '90 days'],
    ['365d', '365 days'],
  ])('maps %s to %s', (input, expected) => {
    expect(rangeToInterval(input)).toBe(expected);
  });

  it('defaults to 24 hours for unknown ranges', () => {
    expect(rangeToInterval('unknown')).toBe('24 hours');
    expect(rangeToInterval('')).toBe('24 hours');
  });
});

describe('rangeToPreviousInterval', () => {
  it.each([
    ['1h', '2 hours'],
    ['6h', '12 hours'],
    ['24h', '48 hours'],
    ['7d', '14 days'],
    ['30d', '60 days'],
    ['90d', '180 days'],
    ['365d', '730 days'],
  ])('maps %s to %s', (input, expected) => {
    expect(rangeToPreviousInterval(input)).toBe(expected);
  });

  it('defaults to 48 hours for unknown ranges', () => {
    expect(rangeToPreviousInterval('unknown')).toBe('48 hours');
  });
});

describe('isHourlyRange', () => {
  it('returns true for hourly ranges', () => {
    expect(isHourlyRange('1h')).toBe(true);
    expect(isHourlyRange('6h')).toBe(true);
    expect(isHourlyRange('24h')).toBe(true);
  });

  it('returns false for daily ranges', () => {
    expect(isHourlyRange('7d')).toBe(false);
    expect(isHourlyRange('30d')).toBe(false);
    expect(isHourlyRange('90d')).toBe(false);
    expect(isHourlyRange('365d')).toBe(false);
  });

  it('returns false for unknown ranges', () => {
    expect(isHourlyRange('unknown')).toBe(false);
  });
});

describe('the shared range window (LEAD-D14)', () => {
  const now = new Date('2026-12-15T18:42:07.000Z');
  const local = (iso: string) => {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
      `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    );
  };

  it.each([
    ['7d', '2026-12-09', '2026-12-02'],
    ['30d', '2026-11-16', '2026-10-17'],
    ['90d', '2026-09-17', '2026-06-19'],
    ['365d', '2025-12-16', '2024-12-16'],
  ])('opens %s on UTC midnight of whole days, like the daily rollup', (range, day, previous) => {
    expect(rangeStartDay(range, 1, now)).toBe(day);
    expect(rangeStartDay(range, 2, now)).toBe(previous);
    expect(rangeCutoff(range, now)).toBe(local(`${day}T00:00:00.000Z`));
    expect(rangePreviousCutoff(range, now)).toBe(local(`${previous}T00:00:00.000Z`));
  });

  it('keeps the hourly ranges rolling', () => {
    expect(rangeStartDay('24h', 1, now)).toBeUndefined();
    expect(rangeCutoff('1h', now)).toBe(local('2026-12-15T17:42:07.000Z'));
    expect(rangeCutoff('6h', now)).toBe(local('2026-12-15T12:42:07.000Z'));
    expect(rangeCutoff('24h', now)).toBe(local('2026-12-14T18:42:07.000Z'));
    expect(rangePreviousCutoff('24h', now)).toBe(local('2026-12-13T18:42:07.000Z'));
    expect(rangeCutoff('unknown', now)).toBe(local('2026-12-14T18:42:07.000Z'));
  });

  it('defaults to the current time', () => {
    jest.useFakeTimers().setSystemTime(now);
    try {
      expect(rangeStartDay('7d')).toBe('2026-12-09');
      expect(rangeCutoff('7d')).toBe(local('2026-12-09T00:00:00.000Z'));
      expect(rangePreviousCutoff('7d')).toBe(local('2026-12-02T00:00:00.000Z'));
    } finally {
      jest.useRealTimers();
    }
  });
});
