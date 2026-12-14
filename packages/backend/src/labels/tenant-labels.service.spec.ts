import { TenantLabelsService } from './tenant-labels.service';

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
      expect(sql).toContain('VALUES ($1, $2, $3), ($1, $4, $5)');
      expect(sql).toContain('ON CONFLICT ("tenant_id", "name", "value") DO UPDATE');
      expect(sql).toContain(`"tenant_labels"."last_seen_at" < now() - interval '1 hour'`);
      expect(params).toEqual(['t1', 'project', 'web', 'team', 'growth']);
    });

    it('writes pairs sorted by name, then value, whatever the caller order', async () => {
      await service.upsert('t1', { team: 'growth', b: '2', a: 'z', '0': 'n' });
      const [sql, params] = query.mock.calls[0]!;
      expect(params).toEqual(['t1', '0', 'n', 'a', 'z', 'b', '2', 'team', 'growth']);
      expect(sql).toContain('VALUES ($1, $2, $3), ($1, $4, $5), ($1, $6, $7), ($1, $8, $9)');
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
      expect(query.mock.calls[1]![1]).toEqual(['t1', 'user', 'bruno']);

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
      expect(query.mock.calls[1]![1]).toEqual(['t1', 'user', 'bruno']);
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
      query.mockImplementation(async (_sql: string, params: string[]) => {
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
          ['t1', 'ticket', 't-7'],
          ['t1', 'pad', 'bad'],
          ['t1', '0', 'zero'],
        ]),
      );
      expect(warn).toHaveBeenCalledWith('Failed to record tenant labels: value too long');
      expect(warn).toHaveBeenCalledWith('Failed to record tenant label "pad": value too long');
      const touched = (service as unknown as { touched: Map<string, number> }).touched;
      expect(touched.has('t1\u0000ticket\u0000t-7')).toBe(true);
      expect(touched.has('t1\u00000\u0000zero')).toBe(true);
      expect(touched.has('t1\u0000pad\u0000bad')).toBe(false);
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
});
