import { TenantLabelsService, isConnectionError } from './tenant-labels.service';

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('TenantLabelsService', () => {
  let query: jest.Mock;
  let service: TenantLabelsService;

  beforeEach(() => {
    query = jest.fn().mockResolvedValue([]);
    service = new TenantLabelsService({ query } as never);
  });

  describe('upsert', () => {
    it('writes every pair in one statement that only refreshes rows older than an hour', async () => {
      await service.upsert('t1', { project: 'web', team: 'growth' });
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).toContain('VALUES ($1, $3, $4, $2::boolean), ($1, $5, $6, $2::boolean)');
      expect(sql).toContain('ON CONFLICT ("tenant_id", "name", "value") DO UPDATE');
      expect(sql).toContain(`"tenant_labels"."last_seen_at" < now() - interval '1 hour'`);
      expect(params).toEqual(['t1', true, 'project', 'web', 'team', 'growth']);
    });

    it('writes pairs sorted by name, then value, whatever the caller order', async () => {
      await service.upsert('t1', { team: 'growth', b: '2', a: 'z', '0': 'n' });
      const [sql, params] = query.mock.calls[0]!;
      expect(params).toEqual(['t1', true, '0', 'n', 'a', 'z', 'b', '2', 'team', 'growth']);
      expect(sql).toContain(
        'VALUES ($1, $3, $4, $2::boolean), ($1, $5, $6, $2::boolean), ($1, $7, $8, $2::boolean), ($1, $9, $10, $2::boolean)',
      );
    });

    it('writes nothing for an empty map', async () => {
      await service.upsert('t1', {});
      expect(query).not.toHaveBeenCalled();
    });

    it('uses the given transaction manager', async () => {
      const managerQuery = jest.fn().mockResolvedValue([]);
      await service.upsert('t1', { a: '1' }, { query: managerQuery } as never);
      expect(managerQuery).toHaveBeenCalledTimes(1);
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe('touch', () => {
    it('writes new pairs and skips them for ten minutes', async () => {
      service.touch('t1', { project: 'web' });
      await flush();
      service.touch('t1', { project: 'web', user: 'bruno' });
      await flush();
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[1]![1]).toEqual(['t1', false, 'user', 'bruno']);

      service.touch('t1', { project: 'web', user: 'bruno' });
      await flush();
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('writes a pair once when concurrent requests carry it before the first write ends', async () => {
      let release!: () => void;
      query.mockImplementationOnce(
        () => new Promise<void>((resolve) => (release = () => resolve())),
      );
      service.touch('t1', { project: 'web' });
      service.touch('t1', { project: 'web' });
      service.touch('t1', { project: 'web', user: 'bruno' });
      expect(query).toHaveBeenCalledTimes(2);
      expect(query.mock.calls[1]![1]).toEqual(['t1', false, 'user', 'bruno']);
      release();
      await flush();
      service.touch('t1', { project: 'web' });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('keeps a newer mark when an older write of the same pair fails', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      const warn = jest
        .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
        .mockImplementation(() => undefined);
      let fail!: () => void;
      query.mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error('slow')))),
      );
      service.touch('t1', { project: 'web' });
      now.mockReturnValue(1_000_000 + 10 * 60 * 1000 + 1);
      service.touch('t1', { project: 'web' });
      fail();
      await flush();
      expect(warn).toHaveBeenCalledWith('Failed to record tenant labels: slow');
      const touched = (service as unknown as { touched: Map<string, number> }).touched;
      expect(touched.get('t1\u0000project\u0000web')).toBe(1_000_000 + 10 * 60 * 1000 + 1);
      now.mockRestore();
    });

    it('writes a pair again once the memo expired', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      service.touch('t1', { project: 'web' });
      await flush();
      now.mockReturnValue(1_000_000 + 10 * 60 * 1000 + 1);
      service.touch('t1', { project: 'web' });
      await flush();
      expect(query).toHaveBeenCalledTimes(2);
      now.mockRestore();
    });

    it('keeps tenants apart', async () => {
      service.touch('t1', { project: 'web' });
      await flush();
      service.touch('t2', { project: 'web' });
      await flush();
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('does nothing for no labels', () => {
      service.touch('t1', {});
      expect(query).not.toHaveBeenCalled();
    });

    it('logs a failure, never throws, and retries the pair next time', async () => {
      query.mockRejectedValueOnce(new Error('db down'));
      const warn = jest
        .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
        .mockImplementation(() => undefined);
      expect(() => service.touch('t1', { project: 'web' })).not.toThrow();
      await flush();
      expect(warn).toHaveBeenCalledWith('Failed to record tenant labels: db down');
      query.mockRejectedValueOnce('boom');
      service.touch('t1', { project: 'web' });
      await flush();
      expect(warn).toHaveBeenCalledWith('Failed to record tenant labels: boom');
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('writes pairs one by one when the batch fails, so one bad pair drops no other', async () => {
      const warn = jest
        .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
        .mockImplementation(() => undefined);
      query.mockImplementation(async (_sql: string, params: Array<string | boolean>) => {
        if (params.includes('bad')) throw new Error('value too long');
        return [];
      });
      service.touch('t1', { ticket: 't-7', pad: 'bad', '0': 'zero' });
      await flush();
      await flush();
      // One batch, then one write per pair.
      expect(query).toHaveBeenCalledTimes(4);
      expect(query.mock.calls.slice(1).map((call) => call[1])).toEqual(
        expect.arrayContaining([
          ['t1', false, 'ticket', 't-7'],
          ['t1', false, 'pad', 'bad'],
          ['t1', false, '0', 'zero'],
        ]),
      );
      expect(warn).toHaveBeenCalledWith('Failed to record tenant labels: value too long');
      expect(warn).toHaveBeenCalledWith('Failed to record tenant label "pad": value too long');
      const touched = (service as unknown as { touched: Map<string, number> }).touched;
      expect(touched.has('t1\u0000ticket\u0000t-7')).toBe(true);
      expect(touched.has('t1\u00000\u0000zero')).toBe(true);
      expect(touched.has('t1\u0000pad\u0000bad')).toBe(false);
    });

    it('retries the pairs one at a time, never two writes at once', async () => {
      jest
        .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
        .mockImplementation(() => undefined);
      let inFlight = 0;
      let maxInFlight = 0;
      const order: string[] = [];
      query.mockImplementation(async (_sql: string, params: Array<string | boolean>) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        inFlight--;
        if (params.length > 4) throw Object.assign(new Error('value too long'), { code: '22001' });
        order.push(String(params[2]));
        return [];
      });
      service.touch('t1', { a: '1', b: '2', c: '3' });
      for (let i = 0; i < 10; i++) await flush();
      expect(query).toHaveBeenCalledTimes(4);
      expect(order).toEqual(['a', 'b', 'c']);
      expect(maxInFlight).toBe(1);
    });

    it.each([
      [
        'a Node errno',
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }),
      ],
      [
        'a connection SQLSTATE',
        Object.assign(new Error('terminating connection'), { code: '57P01' }),
      ],
      ['too many clients', Object.assign(new Error('sorry, too many clients'), { code: '53300' })],
      [
        'a wrapped driver error',
        Object.assign(new Error('query failed'), { driverError: { code: '08006' } }),
      ],
      ['a pool timeout', new Error('timeout exceeded when trying to connect')],
    ])('skips the per-pair retry after %s and forgets every pair', async (_label, err) => {
      const warn = jest
        .spyOn((service as unknown as { logger: { warn: jest.Mock } }).logger, 'warn')
        .mockImplementation(() => undefined);
      query.mockRejectedValueOnce(err);
      service.touch('t1', { a: '1', b: '2' });
      for (let i = 0; i < 5; i++) await flush();
      expect(query).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      const touched = (service as unknown as { touched: Map<string, number> }).touched;
      expect(touched.has('t1\u0000a\u00001')).toBe(false);
      expect(touched.has('t1\u0000b\u00002')).toBe(false);
    });

    it('forgets the oldest pair past its ceiling', async () => {
      const touched = (service as unknown as { touched: Map<string, number> }).touched;
      for (let i = 0; i < 50_000; i++) touched.set(`old-${i}`, Date.now());
      service.touch('t1', { project: 'web' });
      await flush();
      expect(touched.size).toBe(50_000);
      expect(touched.has('old-0')).toBe(false);
      expect(touched.has('t1\u0000project\u0000web')).toBe(true);
    });
  });

  describe('list', () => {
    it('answers nothing without a tenant', async () => {
      await expect(service.list(null)).resolves.toEqual([]);
      expect(query).not.toHaveBeenCalled();
    });

    it('groups values under their name, with key counts and ISO dates', async () => {
      query.mockResolvedValueOnce([
        {
          name: 'project',
          value: 'mobile-app',
          key_count: '0',
          last_seen_at: '2026-12-14 10:00:00',
          value_count: '2',
        },
        {
          name: 'project',
          value: 'website',
          key_count: 2,
          last_seen_at: new Date('2026-12-14T09:00:00.000Z'),
          value_count: 2,
        },
        { name: 'team', value: 'growth', key_count: 1, last_seen_at: null, value_count: 1 },
      ]);
      await expect(service.list('t1')).resolves.toEqual([
        {
          name: 'project',
          value_count: 2,
          values: [
            { value: 'mobile-app', key_count: 0, last_seen_at: '2026-12-14 10:00:00' },
            { value: 'website', key_count: 2, last_seen_at: '2026-12-14T09:00:00.000Z' },
          ],
        },
        {
          name: 'team',
          value_count: 1,
          values: [{ value: 'growth', key_count: 1, last_seen_at: null }],
        },
      ]);
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).toContain('jsonb_each_text(a."labels")');
      expect(sql).toContain('a."is_playground" = false');
      expect(sql).toContain('FULL OUTER JOIN key_pairs');
      expect(sql).toContain('ORDER BY last_seen_at DESC NULLS LAST, value');
      expect(sql).toContain('COUNT(*) OVER (PARTITION BY name)');
      expect(sql).toContain('WHERE rank <= $2');
      expect(params).toEqual(['t1', 100]);
    });
  });

  describe('getPair', () => {
    it('answers null without a tenant', async () => {
      await expect(service.getPair(null, 'project', 'website')).resolves.toBeNull();
      expect(query).not.toHaveBeenCalled();
    });

    it('lists the live keys that carry the pair, with its first and last sighting', async () => {
      query
        .mockResolvedValueOnce([
          { agent_name: 'a-key', display_name: 'A key', labels: { project: 'website' } },
          { agent_name: 'b-key', display_name: null, labels: null },
        ])
        .mockResolvedValueOnce([
          {
            first_seen_at: new Date('2026-12-01T08:00:00.000Z'),
            last_seen_at: '2026-12-14 10:00:00',
          },
        ]);
      await expect(service.getPair('t1', 'project', 'website')).resolves.toEqual({
        name: 'project',
        value: 'website',
        key_count: 2,
        keys: [
          { agent_name: 'a-key', display_name: 'A key', labels: { project: 'website' } },
          { agent_name: 'b-key', display_name: null, labels: {} },
        ],
        first_seen_at: '2026-12-01T08:00:00.000Z',
        last_seen_at: '2026-12-14 10:00:00',
        header_only: false,
      });
      expect(query).toHaveBeenCalledTimes(2);
      const [keySql, keyParams] = query.mock.calls[0]!;
      expect(keySql).toContain('a."deleted_at" IS NULL');
      expect(keySql).toContain('a."is_playground" = false');
      expect(keySql).toContain('a."labels" @> $2::jsonb');
      expect(keyParams).toEqual(['t1', '{"project":"website"}']);
      const [seenSql, seenParams] = query.mock.calls[1]!;
      expect(seenSql).toContain('FROM "tenant_labels"');
      expect(seenParams).toEqual(['t1', 'project', 'website']);
    });

    it('keeps a pair only a key carries, with no dates', async () => {
      query
        .mockResolvedValueOnce([{ agent_name: 'a-key', display_name: null, labels: { team: 'x' } }])
        .mockResolvedValueOnce([]);
      await expect(service.getPair('t1', 'team', 'x')).resolves.toMatchObject({
        key_count: 1,
        first_seen_at: null,
        last_seen_at: null,
      });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('falls back to the requests when tenant_labels has no row and no key carries the pair', async () => {
      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { first_seen_at: '2026-12-14 09:00:00', last_seen_at: '2026-12-14 09:05:00' },
        ]);
      await expect(service.getPair('t1', 'ticket', 't-99')).resolves.toEqual({
        name: 'ticket',
        value: 't-99',
        key_count: 0,
        keys: [],
        first_seen_at: '2026-12-14 09:00:00',
        last_seen_at: '2026-12-14 09:05:00',
        header_only: false,
      });
      const [sql, params] = query.mock.calls[2]!;
      expect(sql).toContain('FROM "requests" r');
      expect(sql).toContain(`r."labels" <> '{}'::jsonb`);
      expect(params).toEqual(['t1', '{"ticket":"t-99"}']);
    });

    it('upsert records a key write as key_carried and never turns it back (LEAD-D23)', async () => {
      await service.upsert('t1', { project: 'web' });
      const [sql, params] = query.mock.calls[0]!;
      expect(params[1]).toBe(true);
      expect(sql).toContain(
        `"key_carried" = "tenant_labels"."key_carried" OR EXCLUDED."key_carried"`,
      );
      expect(sql).toContain(
        `OR (EXCLUDED."key_carried" AND "tenant_labels"."key_carried" IS NOT TRUE)`,
      );
      service.touch('t1', { ticket: 't-1' });
      await flush();
      expect(query.mock.calls[1]![1]).toEqual(['t1', false, 'ticket', 't-1']);
    });

    it('claims a header source when no key carries the pair or was recorded with it', async () => {
      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            first_seen_at: '2026-12-14 09:00:00',
            last_seen_at: '2026-12-14 09:05:00',
            key_carried: false,
          },
        ])
        .mockResolvedValueOnce([{ found: false }]);
      await expect(service.getPair('t1', 'ticket', 't-99')).resolves.toMatchObject({
        key_count: 0,
        header_only: true,
      });
      const [sql, params] = query.mock.calls[2]!;
      expect(sql).toContain('a."labels" @> $2::jsonb');
      expect(sql).not.toContain('deleted_at');
      expect(sql).not.toContain('is_playground');
      expect(params).toEqual(['t1', '{"ticket":"t-99"}']);
    });

    it('makes no header claim when a deleted key carries the pair', async () => {
      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            first_seen_at: '2026-12-14 09:00:00',
            last_seen_at: '2026-12-14 09:05:00',
            key_carried: false,
          },
        ])
        .mockResolvedValueOnce([{ found: true }]);
      await expect(service.getPair('t1', 'ticket', 't-99')).resolves.toMatchObject({
        header_only: false,
      });
    });

    it.each([
      ['a key carried it', true],
      ['that is unknown', null],
    ])('makes no header claim when %s', async (_name, keyCarried) => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          first_seen_at: '2026-12-14 09:00:00',
          last_seen_at: '2026-12-14 09:05:00',
          key_carried: keyCarried,
        },
      ]);
      await expect(service.getPair('t1', 'ticket', 't-99')).resolves.toMatchObject({
        header_only: false,
      });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('makes no header claim when the key query answers no row', async () => {
      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            first_seen_at: '2026-12-14 09:00:00',
            last_seen_at: '2026-12-14 09:05:00',
            key_carried: false,
          },
        ])
        .mockResolvedValueOnce([]);
      await expect(service.getPair('t1', 'ticket', 't-99')).resolves.toMatchObject({
        header_only: false,
      });
    });

    it('answers null for a pair nothing ever used', async () => {
      query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ first_seen_at: null, last_seen_at: null }]);
      await expect(service.getPair('t1', 'project', 'nope')).resolves.toBeNull();
    });

    it('answers null when the requests query returns no row', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
      await expect(service.getPair('t1', 'project', 'nope')).resolves.toBeNull();
    });
  });
});

describe('isConnectionError', () => {
  it('tells a lost connection from a refused value', () => {
    expect(isConnectionError(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isConnectionError(Object.assign(new Error('x'), { code: '08001' }))).toBe(true);
    expect(isConnectionError(new Error('Connection terminated unexpectedly'))).toBe(true);
    expect(isConnectionError(Object.assign(new Error('x'), { code: '22001' }))).toBe(false);
    expect(isConnectionError(Object.assign(new Error('x'), { code: '23505' }))).toBe(false);
    expect(isConnectionError(Object.assign(new Error('x'), { code: 'custom' }))).toBe(false);
    expect(isConnectionError(new Error('value too long'))).toBe(false);
    expect(isConnectionError({ message: 'timeout exceeded when trying to connect' })).toBe(false);
    expect(isConnectionError('boom')).toBe(false);
    expect(isConnectionError(null)).toBe(false);
  });
});
