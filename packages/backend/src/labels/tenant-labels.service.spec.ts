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
        },
        {
          name: 'project',
          value: 'website',
          key_count: 2,
          last_seen_at: new Date('2026-12-14T09:00:00.000Z'),
        },
        { name: 'team', value: 'growth', key_count: 1, last_seen_at: null },
      ]);
      await expect(service.list('t1')).resolves.toEqual([
        {
          name: 'project',
          values: [
            { value: 'mobile-app', key_count: 0, last_seen_at: '2026-12-14 10:00:00' },
            { value: 'website', key_count: 2, last_seen_at: '2026-12-14T09:00:00.000Z' },
          ],
        },
        { name: 'team', values: [{ value: 'growth', key_count: 1, last_seen_at: null }] },
      ]);
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).toContain('jsonb_each_text(a."labels")');
      expect(sql).toContain('a."is_playground" = false');
      expect(sql).toContain('FULL OUTER JOIN key_pairs');
      expect(params).toEqual(['t1']);
    });
  });
});
