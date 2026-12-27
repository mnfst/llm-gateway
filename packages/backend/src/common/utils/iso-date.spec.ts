import { toIsoDate } from './iso-date';

describe('toIsoDate', () => {
  it('formats a Date as ISO-8601', () => {
    expect(toIsoDate(new Date('2026-12-16T20:43:08.000Z'))).toBe('2026-12-16T20:43:08.000Z');
  });

  it('parses a date string to ISO-8601', () => {
    expect(toIsoDate('2026-12-16T20:43:08Z')).toBe('2026-12-16T20:43:08.000Z');
  });

  it('keeps a string that is no date, and answers empty for nothing', () => {
    expect(toIsoDate('not a date')).toBe('not a date');
    expect(toIsoDate(null)).toBe('');
    expect(toIsoDate(undefined)).toBe('');
  });
});
