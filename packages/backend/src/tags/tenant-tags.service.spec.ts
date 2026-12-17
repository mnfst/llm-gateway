import { TenantTagsService } from './tenant-tags.service';

jest.mock('../common/utils/postgres-sql', () => ({ sqlNow: () => '2026-12-16T10:00:00.000' }));

describe('TenantTagsService', () => {
  let query: jest.Mock;
  let service: TenantTagsService;

  beforeEach(() => {
    query = jest.fn().mockResolvedValue([]);
    service = new TenantTagsService({ query } as never);
  });

  describe('forgetUnused', () => {
    it('deletes the given pairs nothing uses, in one statement per chunk', async () => {
      await service.forgetUnused('t1', [
        ['project', 'web'],
        ['team', 'growth'],
        ['project', 'web'],
      ]);
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).toContain('DELETE FROM "tenant_tags" t');
      expect(sql).toContain('unnest($2::text[], $3::text[]) AS p(name, value)');
      expect(sql).toContain('a."deleted_at" IS NULL AND a."is_playground" = false');
      expect(sql).toContain(`nr."target_type" = 'tag'`);
      expect(sql).toContain(`r."tags" <> '{}'::jsonb`);
      expect(sql.match(/jsonb_build_object\(p\.name, p\.value\)/g)).toHaveLength(2);
      // Deduplicated, the tenant in $1 for every subquery.
      expect(params).toEqual(['t1', ['project', 'team'], ['web', 'growth']]);
    });

    it('checks the pairs 200 at a time', async () => {
      const pairs = Array.from({ length: 450 }, (_, i): [string, string] => ['n', `v${i}`]);
      await service.forgetUnused('t1', pairs);
      expect(query.mock.calls.map(([, params]) => (params as string[][])[2]!.length)).toEqual([
        200, 200, 50,
      ]);
    });

    it('runs no query for no pair', async () => {
      await service.forgetUnused('t1', []);
      expect(query).not.toHaveBeenCalled();
    });
  });

  describe('forgetUnusedAfterWrite', () => {
    it('forgets the pairs', async () => {
      await service.forgetUnusedAfterWrite('t1', [['team', 'growth']]);
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('skips an empty list', async () => {
      await service.forgetUnusedAfterWrite('t1', []);
      expect(query).not.toHaveBeenCalled();
    });

    it('logs a failure instead of throwing: the write already succeeded', async () => {
      query.mockRejectedValueOnce(new Error('statement timeout'));
      const warn = jest
        .spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn')
        .mockImplementation(() => undefined);
      await expect(service.forgetUnusedAfterWrite('t1', [['a', 'b']])).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith('Could not forget unused tag pairs: statement timeout');
    });
  });

  describe('upsert', () => {
    it('writes every pair in one statement that only refreshes rows older than an hour', async () => {
      await service.upsert('t1', { project: 'web', team: 'growth' });
      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).toContain(
        'VALUES ($1, $3, $4, $2::timestamp, $2::timestamp), ($1, $5, $6, $2::timestamp, $2::timestamp)',
      );
      expect(sql).toContain('ON CONFLICT ("tenant_id", "name", "value") DO UPDATE');
      expect(sql).toContain(`"tenant_tags"."last_seen_at" < $2::timestamp - interval '1 hour'`);
      // The Node clock (sqlNow), not the database session's now().
      expect(sql).not.toContain('now()');
      expect(params).toEqual(['t1', '2026-12-16T10:00:00.000', 'project', 'web', 'team', 'growth']);
    });

    it('writes pairs sorted by name, whatever the caller order', async () => {
      await service.upsert('t1', { team: 'growth', b: '2', a: 'z', '0': 'n' });
      const [sql, params] = query.mock.calls[0]!;
      expect(params).toEqual([
        't1',
        '2026-12-16T10:00:00.000',
        '0',
        'n',
        'a',
        'z',
        'b',
        '2',
        'team',
        'growth',
      ]);
      expect(sql).toMatch(
        /\(\$1, \$3, \$4, .*\(\$1, \$5, \$6, .*\(\$1, \$7, \$8, .*\(\$1, \$9, \$10, /s,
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
      expect(sql).toContain('jsonb_each_text(a."tags")');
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
          { agent_name: 'a-key', display_name: 'A key', tags: { project: 'website' } },
          { agent_name: 'b-key', display_name: null, tags: null },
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
          { agent_name: 'a-key', display_name: 'A key', tags: { project: 'website' } },
          { agent_name: 'b-key', display_name: null, tags: {} },
        ],
        first_seen_at: '2026-12-01T08:00:00.000Z',
        last_seen_at: '2026-12-14 10:00:00',
      });
      expect(query).toHaveBeenCalledTimes(2);
      const [keySql, keyParams] = query.mock.calls[0]!;
      expect(keySql).toContain('a."deleted_at" IS NULL');
      expect(keySql).toContain('a."is_playground" = false');
      expect(keySql).toContain('a."tags" @> $2::jsonb');
      expect(keyParams).toEqual(['t1', '{"project":"website"}']);
      const [seenSql, seenParams] = query.mock.calls[1]!;
      expect(seenSql).toContain('FROM "tenant_tags"');
      expect(seenParams).toEqual(['t1', 'project', 'website']);
    });

    it('keeps a pair only a key carries, with no dates', async () => {
      query
        .mockResolvedValueOnce([{ agent_name: 'a-key', display_name: null, tags: { team: 'x' } }])
        .mockResolvedValueOnce([]);
      await expect(service.getPair('t1', 'team', 'x')).resolves.toMatchObject({
        key_count: 1,
        first_seen_at: null,
        last_seen_at: null,
      });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('falls back to the requests when tenant_tags has no row and no key carries the pair', async () => {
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
      });
      const [sql, params] = query.mock.calls[2]!;
      expect(sql).toContain('FROM "requests" r');
      expect(sql).toContain(`r."tags" <> '{}'::jsonb`);
      expect(params).toEqual(['t1', '{"ticket":"t-99"}']);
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
