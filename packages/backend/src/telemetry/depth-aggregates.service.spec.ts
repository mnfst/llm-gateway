import type { Repository } from 'typeorm';
import type { ManifestRequest } from '../entities/request.entity';
import { DepthAggregatesService } from './depth-aggregates.service';
import { detectDeployment } from './deployment';

jest.mock('./deployment', () => ({ detectDeployment: jest.fn(() => 'docker') }));

interface Rows {
  team: unknown[];
  latency: unknown[];
  outcomes: unknown[];
  origins: unknown[];
  features: unknown[];
}

function makeService(rows: Partial<Rows>, fail?: Error) {
  const all: Rows = {
    team: [{ users_total: '3', users_active: '2' }],
    latency: [{ p50: 1234.4, p95: '9876.6' }],
    outcomes: [],
    origins: [],
    features: [{}],
    ...rows,
  };
  const query = jest.fn((sql: string) => {
    if (fail) return Promise.reject(fail);
    if (sql.includes('percentile_cont')) return Promise.resolve(all.latency);
    if (sql.includes('FROM "user"')) return Promise.resolve(all.team);
    if (sql.includes('r.error_origin AS bucket')) return Promise.resolve(all.origins);
    if (sql.includes("'healed'")) return Promise.resolve(all.outcomes);
    return Promise.resolve(all.features);
  });
  const repo = { manager: { query } } as unknown as Repository<ManifestRequest>;
  return { service: new DepthAggregatesService(repo), query };
}

describe('DepthAggregatesService', () => {
  it('builds the whole group from the five queries', async () => {
    const { service } = makeService({
      outcomes: [
        { bucket: 'success', count: '90' },
        { bucket: 'fallback', count: '6' },
        { bucket: 'healed', count: '1' },
        { bucket: 'failed', count: '3' },
      ],
      origins: [
        { bucket: 'provider', count: '2' },
        { bucket: null, count: '1' },
        { bucket: 'made-up', count: '4' },
      ],
      features: [{ fallback_routes: '3', header_tiers: '0', autofix: '1' }],
    });

    await expect(service.build()).resolves.toEqual({
      deployment: 'docker',
      users_total: 3,
      users_active_24h: 2,
      latency_ms_p50: 1234,
      latency_ms_p95: 9877,
      requests_by_outcome: { success: 90, fallback: 6, healed: 1, failed: 3 },
      errors_by_origin: { provider: 2, unknown: 1, other: 4 },
      features_in_use: { fallback_routes: 3, header_tiers: 0, autofix: 1 },
    });
    expect(detectDeployment).toHaveBeenCalled();
  });

  it('sends null latencies when no request succeeded in the window', async () => {
    const { service } = makeService({ latency: [{ p50: null, p95: null }] });

    const depth = await service.build();

    expect(depth).toMatchObject({ latency_ms_p50: null, latency_ms_p95: null });
  });

  it('reads an empty install as zeros, not as a missing group', async () => {
    const { service } = makeService({ team: [], latency: [], features: [] });

    await expect(service.build()).resolves.toMatchObject({
      deployment: 'docker',
      users_total: 0,
      users_active_24h: 0,
      latency_ms_p50: null,
      requests_by_outcome: {},
      features_in_use: {},
    });
  });

  it('leaves the whole group out when a query fails', async () => {
    const { service } = makeService({}, new Error('relation "header_tiers" does not exist'));

    await expect(service.build()).resolves.toEqual({});
  });

  it('scopes every request aggregate to the last 24 hours', async () => {
    const { service, query } = makeService({});
    await service.build();

    const requestQueries = query.mock.calls
      .map(([sql]) => sql as string)
      .filter((sql) => sql.includes('FROM requests r'));
    expect(requestQueries).toHaveLength(4);
    for (const sql of requestQueries) {
      expect(sql).toContain(`r.timestamp >= NOW() - INTERVAL '24 hours'`);
    }
  });
});
