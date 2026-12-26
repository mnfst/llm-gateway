import { mockScopeResolver } from '../__tests__/scope.fixture';
import { MessagesQueryService } from './messages-query.service';

/**
 * The Requests "Tags" filter options (S4, plan 4.3): the tag names of the
 * range with their values, narrowed by the active filters on the other names.
 */

function makeService(rows: Array<{ name: string; value: string }> = [], withRequestRepo = true) {
  const scopeQuery = jest.fn(async (_sql: string, [, name]: unknown[]) => [{ id: `id-${name}` }]);
  const requestRepo = withRequestRepo
    ? { query: jest.fn().mockResolvedValue(rows), createQueryBuilder: jest.fn() }
    : undefined;
  const service = new MessagesQueryService(
    mockScopeResolver(scopeQuery),
    { query: jest.fn(), createQueryBuilder: jest.fn() } as never,
    { find: jest.fn().mockResolvedValue([]) } as never,
    requestRepo as never,
  );
  return { service, requestRepo };
}

describe('MessagesQueryService.getTagFilterOptions', () => {
  it('returns nothing without a requests table or a tenant', async () => {
    await expect(
      makeService([], false).service.getTagFilterOptions({ tenantId: 't1' }),
    ).resolves.toEqual([]);
    const { service, requestRepo } = makeService();
    await expect(service.getTagFilterOptions({ tenantId: null })).resolves.toEqual([]);
    expect(requestRepo!.query).not.toHaveBeenCalled();
  });

  it('groups the rows by name, keeping the order the query returns', async () => {
    const { service, requestRepo } = makeService([
      { name: 'project', value: 'website' },
      { name: 'project', value: 'mobile-app' },
      { name: 'team', value: 'growth' },
    ]);
    const options = await service.getTagFilterOptions({ tenantId: 't1', range: '7d' });
    expect(options).toEqual([
      { name: 'project', values: ['website', 'mobile-app'] },
      { name: 'team', values: ['growth'] },
    ]);
    const [sql, params] = requestRepo!.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['t1', expect.any(String), []]);
    expect(sql).toContain("r.tags <> '{}'::jsonb");
    expect(sql).toContain('jsonb_each_text(r.tags)');
    expect(sql).toContain('NOT (pair.key = ANY($3::text[]))');
    expect(sql).toContain('ORDER BY last_seen DESC, value ASC');
    expect(sql).toContain('WHERE position <= 100');
  });

  it('lists a filtered name from the requests that match the OTHER filters (S4-D2)', async () => {
    const { service, requestRepo } = makeService();
    await service.getTagFilterOptions({
      tenantId: 't1',
      range: '24h',
      tagFilters: { project: 'website', team: 'growth' },
    });
    const [sql, params] = requestRepo!.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([
      't1',
      expect.any(String),
      ['project', 'team'],
      '{"project":"website"}',
      '{"team":"growth"}',
      'project',
      '{"team":"growth"}',
      'team',
      '{"project":"website"}',
    ]);
    // Unfiltered names: every filter applies.
    expect(sql).toContain('NOT (pair.key = ANY($3::text[]))');
    expect(sql).toContain("r.tags @> $4::jsonb AND r.tags <> '{}'::jsonb");
    expect(sql).toContain("r.tags @> $5::jsonb AND r.tags <> '{}'::jsonb");
    // "project": only the team filter applies.
    expect(sql).toContain('SELECT $6::text AS name, r.tags ->> $6 AS value');
    expect(sql).toContain("r.tags @> $7::jsonb AND r.tags <> '{}'::jsonb");
    expect(sql).toContain('AND r.tags ? $6');
    // "team": only the project filter applies.
    expect(sql).toContain("r.tags @> $9::jsonb AND r.tags <> '{}'::jsonb");
    expect(sql).toContain('AND r.tags ? $8');
    expect(sql.match(/UNION ALL/g)).toHaveLength(2);
  });

  it('narrows every branch by the platform filter but lists no values for it', async () => {
    const { service, requestRepo } = makeService();
    await service.getTagFilterOptions({
      tenantId: 't1',
      range: '7d',
      tagFilters: { '@platform': ['openclaw'], team: 'growth' },
    });
    const [sql, params] = requestRepo!.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([
      't1',
      expect.any(String),
      ['team'],
      ['openclaw'],
      '{"team":"growth"}',
      'team',
      ['openclaw'],
    ]);
    expect(sql).toContain('NOT (pair.key = ANY($3::text[]))');
    expect(sql).toContain('EXISTS (SELECT 1 FROM agents pf WHERE pf.id = r.agent_id');
    expect(sql).toContain('ANY($4::text[])');
    // "team": only the platform filter applies.
    expect(sql).toContain('SELECT $6::text AS name, r.tags ->> $6 AS value');
    expect(sql).toContain('ANY($7::text[])');
    expect(sql.match(/UNION ALL/g)).toHaveLength(1);
  });

  it('scopes to the picked key and defaults to the 90-day window', async () => {
    const { service, requestRepo } = makeService();
    await service.getTagFilterOptions({ tenantId: 't1', agent_name: 'demo-agent' });
    const [sql, params] = requestRepo!.query.mock.calls[0] as [string, unknown[]];
    expect(params.slice(0, 3)).toEqual(['t1', expect.any(String), 'id-demo-agent']);
    expect(sql).toContain('r.agent_id = $3');
    const cutoff = new Date(String(params[1]).replace(' ', 'T') + 'Z').getTime();
    const days = (Date.now() - cutoff) / 86_400_000;
    expect(days).toBeGreaterThan(89);
    expect(days).toBeLessThan(91);
  });

  it('reuses the options of the same scope and filters, in any filter order', async () => {
    const { service, requestRepo } = makeService([{ name: 'team', value: 'growth' }]);
    const first = await service.getTagFilterOptions({
      tenantId: 't1',
      range: '7d',
      tagFilters: { project: 'website', team: 'growth' },
    });
    const again = await service.getTagFilterOptions({
      tenantId: 't1',
      range: '7d',
      tagFilters: { team: 'growth', project: 'website' },
    });
    expect(again).toBe(first);
    expect(requestRepo!.query).toHaveBeenCalledTimes(1);
    await service.getTagFilterOptions({
      tenantId: 't1',
      range: '7d',
      tagFilters: { team: 'support' },
    });
    expect(requestRepo!.query).toHaveBeenCalledTimes(2);
  });
});
