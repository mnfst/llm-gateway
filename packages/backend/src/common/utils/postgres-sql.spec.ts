import {
  computeCutoff,
  sqlCastFloat,
  sqlCastInterval,
  sqlDateBucket,
  sqlHourBucket,
  sqlNow,
  sqlSanitizeCost,
  sqlUtcTimestamp,
  storageTimeZone,
  timestampDefault,
  timestampType,
  toSqlTimestamp,
  toLocalSqlTimestamp,
} from './postgres-sql';

describe('postgres-sql', () => {
  describe('timestamp helpers', () => {
    it('uses `timestamp` as the column type', () => {
      expect(timestampType()).toBe('timestamp');
    });

    it('returns a factory that emits NOW() when invoked', () => {
      const factory = timestampDefault();
      expect(typeof factory).toBe('function');
      expect(factory()).toBe('NOW()');
    });
  });

  describe('computeCutoff', () => {
    const FIXED_NOW = new Date('2026-04-20T12:00:00').getTime();

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(FIXED_NOW);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('subtracts the given number of days and returns a local-ISO string', () => {
      const out = computeCutoff('7 days');
      expect(out).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
      // No TZ suffix.
      expect(out.endsWith('Z')).toBe(false);
      // 7 days before 2026-04-20 is 2026-04-13.
      expect(out.startsWith('2026-04-13')).toBe(true);
    });

    it('supports singular day/hour forms', () => {
      expect(computeCutoff('1 day').startsWith('2026-04-19')).toBe(true);
      expect(computeCutoff('1 hour').startsWith('2026-04-20T11:')).toBe(true);
    });

    it('subtracts hours for the "hours" unit', () => {
      // 24 hours before noon on 2026-04-20 is noon on 2026-04-19.
      expect(computeCutoff('24 hours').startsWith('2026-04-19T12:')).toBe(true);
    });

    it('defaults to 24 hours and warns on unrecognized intervals', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const out = computeCutoff('not-an-interval');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('unrecognized interval'));
      expect(out.startsWith('2026-04-19T12:')).toBe(true);
      warn.mockRestore();
    });
  });

  describe('sqlNow', () => {
    it('returns a local ISO string for the current time', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-02T03:04:05').getTime());
      expect(sqlNow()).toBe('2026-01-02T03:04:05');
      jest.useRealTimers();
    });
  });

  describe('SQL expression helpers', () => {
    it('sqlHourBucket reads the column in the process timezone and formats its UTC hour', () => {
      const zone = storageTimeZone();
      expect(sqlHourBucket('ts')).toBe(
        `to_char(date_trunc('hour', ((ts AT TIME ZONE '${zone}') AT TIME ZONE 'UTC')), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
      );
    });

    it('sqlDateBucket reads the column in the process timezone and formats its UTC day', () => {
      const zone = storageTimeZone();
      expect(sqlDateBucket('created_at')).toBe(
        `to_char(((created_at AT TIME ZONE '${zone}') AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD')`,
      );
    });

    it('storageTimeZone is the process timezone, UTC when Intl has none', () => {
      expect(storageTimeZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
      const spy = jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: '' } as Intl.ResolvedDateTimeFormatOptions);
      try {
        expect(storageTimeZone()).toBe('UTC');
      } finally {
        spy.mockRestore();
      }
    });

    it('storageTimeZone reads an empty TZ (Etc/Unknown) as UTC, a zone Postgres accepts', () => {
      const spy = jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: 'Etc/Unknown' } as Intl.ResolvedDateTimeFormatOptions);
      try {
        expect(storageTimeZone()).toBe('UTC');
      } finally {
        spy.mockRestore();
      }
    });

    it('sqlUtcTimestamp quotes the zone name', () => {
      const spy = jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: "Odd/Zo'ne" } as Intl.ResolvedDateTimeFormatOptions);
      try {
        expect(sqlUtcTimestamp('ts')).toBe(`((ts AT TIME ZONE 'Odd/Zo''ne') AT TIME ZONE 'UTC')`);
      } finally {
        spy.mockRestore();
      }
    });

    it('sqlCastFloat appends ::float', () => {
      expect(sqlCastFloat('cost')).toBe('cost::float');
    });

    it('sqlSanitizeCost returns NULL for negative costs', () => {
      expect(sqlSanitizeCost('cost')).toBe('CASE WHEN cost >= 0 THEN cost ELSE NULL END');
    });

    it('sqlCastInterval wraps a named parameter in CAST(... AS interval)', () => {
      expect(sqlCastInterval('since')).toBe('CAST(:since AS interval)');
    });
  });

  describe('toSqlTimestamp', () => {
    it('formats a Date as a space-separated string without T or Z (19 chars)', () => {
      const out = toSqlTimestamp(new Date('2026-04-20T12:34:56.789Z'));
      expect(out).toBe('2026-04-20 12:34:56');
      expect(out).not.toContain('T');
      expect(out).not.toContain('Z');
      expect(out).toHaveLength(19);
    });

    it('defaults to the current time when no Date is given', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-02T03:04:05.000Z').getTime());
      expect(toSqlTimestamp()).toBe('2026-01-02 03:04:05');
      jest.useRealTimers();
    });
  });

  describe('toLocalSqlTimestamp', () => {
    it('formats a Date in local time as a space-separated string (no T or Z)', () => {
      const d = new Date('2026-04-20T12:34:56.789Z');
      const pad = (n: number) => String(n).padStart(2, '0');
      const expected =
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
        `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      const out = toLocalSqlTimestamp(d);
      expect(out).toBe(expected);
      expect(out).not.toContain('T');
      expect(out).not.toContain('Z');
      expect(out).toHaveLength(19);
    });

    it('round-trips to the same instant when parsed as local time', () => {
      // Unlike toSqlTimestamp (UTC), the local string read back as local time
      // recovers the original instant — this is the property period boundaries
      // rely on to line up with locally-stored agent_messages.timestamp rows.
      const d = new Date('2026-04-20T12:34:56.000Z');
      expect(new Date(toLocalSqlTimestamp(d).replace(' ', 'T')).getTime()).toBe(d.getTime());
    });

    it('defaults to the current time when no Date is given', () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-01-02T03:04:05.000Z').getTime());
      expect(toLocalSqlTimestamp()).toBe(toLocalSqlTimestamp(new Date()));
      jest.useRealTimers();
    });
  });
});
