import {
  PLATFORM_SERIES_ALIAS,
  platformPredicate,
  platformSeriesJoin,
  platformSeriesJoinCondition,
  platformSeriesKey,
} from './platform-filter-sql';

describe('platform filter SQL', () => {
  it('filters with a correlated EXISTS on the key id and its tenant', () => {
    expect(platformPredicate('r', '$4')).toBe(
      'EXISTS (SELECT 1 FROM agents pf WHERE pf.id = r.agent_id AND pf.tenant_id = r.tenant_id AND pf.agent_platform = ANY($4::text[]))',
    );
  });

  it('reads the platform series from a joined key, __none__ without a platform', () => {
    expect(PLATFORM_SERIES_ALIAS).toBe('ps');
    expect(platformSeriesJoinCondition('at')).toBe(
      'ps.id = at.agent_id AND ps.tenant_id = at.tenant_id',
    );
    // A row of another tenant's key never takes that key's platform.
    expect(platformSeriesJoin('t', '$1')).toBe(
      'LEFT JOIN agents ps ON ps.id = t.agent_id AND ps.tenant_id = $1',
    );
    expect(platformSeriesKey()).toBe("COALESCE('v:' || ps.agent_platform, '__none__')");
  });
});
