import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ModelOverviewQueryDto } from './dto/model-overview-query.dto';
import { ModelOverviewService } from './model-overview.service';

const row = {
  bucket: '2026-12-01',
  provider: 'openai',
  auth_type: 'api_key' as string | null,
  model: 'gpt-4o',
  connection_id: 'c1' as string | null,
  agent_name: 'hermes' as string | null,
  attempts: '3',
  succeeded: '2',
  tokens: '30',
  cost: '1.5' as string | null,
  last_used_at: new Date('2026-12-01T10:00:00Z'),
};

function setup(rows: object[]) {
  const query: Record<string, jest.Mock> = { getRawMany: jest.fn().mockResolvedValue(rows) };
  for (const method of [
    'select',
    'addSelect',
    'where',
    'andWhere',
    'groupBy',
    'addGroupBy',
    'orderBy',
  ]) {
    query[method] = jest.fn().mockReturnValue(query);
  }
  const catalog = {
    listModels: jest
      .fn()
      .mockResolvedValue([
        { id: 'openai/gpt-4o', offers: [{ provider: 'openai', model: 'gpt-4o' }] },
      ]),
  };
  const service = new ModelOverviewService(
    { createQueryBuilder: jest.fn().mockReturnValue(query) } as never,
    catalog as never,
  );
  return { service, query };
}

describe('ModelOverviewService', () => {
  it('answers null for a model the store does not have', async () => {
    const { service, query } = setup([]);
    expect(await service.getOverview('t1', 'openai/nope')).toBeNull();
    expect(query.getRawMany).not.toHaveBeenCalled();
  });

  it('adds up the model by key, by connection and by day, and leaves other models out', async () => {
    const { service, query } = setup([
      row,
      { ...row, bucket: '2026-12-02', last_used_at: new Date('2026-12-02T10:00:00Z') },
      { ...row, bucket: '2026-12-02', agent_name: 'atlas', attempts: '9', cost: null },
      { ...row, agent_name: null, auth_type: null, connection_id: null, cost: null },
      { ...row, model: 'gpt-5', attempts: '100' },
    ]);
    const overview = (await service.getOverview('t1', 'openai/gpt-4o'))!;
    expect(overview.range).toBe('30d');
    expect(overview.totals).toEqual({ attempts: 18, succeeded: 8, tokens: 120, cost_usd: 3 });
    expect(overview.keys.map((key) => [key.name, key.attempts, key.cost_usd])).toEqual([
      ['atlas', 9, null],
      ['hermes', 6, 3],
      ['Unknown key', 3, null],
    ]);
    expect(overview.keys[1].last_used_at).toBe('2026-12-02T10:00:00.000Z');
    expect(overview.connections.map((c) => [c.connection_id, c.auth_type, c.attempts])).toEqual([
      ['c1', 'api_key', 15],
      [null, 'api_key', 3],
    ]);
    expect(overview.series.keys).toEqual(['atlas', 'hermes', 'Unknown key']);
    expect(overview.series.attempts).toEqual([
      { date: '2026-12-01', hermes: 3, 'Unknown key': 3 },
      { date: '2026-12-02', hermes: 3, atlas: 9 },
    ]);
    expect(overview.series.cost[1]).toEqual({ date: '2026-12-02', hermes: 1.5, atlas: 0 });
    expect(overview.series.tokens[0]).toEqual({
      date: '2026-12-01',
      hermes: 30,
      'Unknown key': 30,
    });
    expect(query.andWhere).not.toHaveBeenCalledWith(
      'at.tenant_provider_id = :connection',
      expect.anything(),
    );
  });

  it('keeps the latest use of a key whatever the order of the rows', async () => {
    const { service } = setup([
      { ...row, last_used_at: new Date('2026-12-05T10:00:00Z') },
      { ...row, bucket: '2026-12-02' },
    ]);
    const overview = (await service.getOverview('t1', 'openai/gpt-4o'))!;
    expect(overview.keys[0].last_used_at).toBe('2026-12-05T10:00:00.000Z');
  });

  it('reads by the hour over a day, for one connection and one key', async () => {
    const { service, query } = setup([{ ...row, bucket: '2026-12-01T10:00:00Z' }]);
    const overview = (await service.getOverview('t1', 'openai/gpt-4o', {
      range: '24h',
      provider: 'openai',
      auth_type: 'api_key',
      connection: 'c1',
      agent: 'hermes',
    }))!;
    expect(overview.series.attempts).toEqual([{ hour: '2026-12-01T10:00:00Z', hermes: 3 }]);
    expect(query.where).toHaveBeenCalledWith(expect.any(String), { interval: '24 hours' });
    expect(query.andWhere).toHaveBeenCalledWith('at.tenant_provider_id = :connection', {
      connection: 'c1',
    });
    expect(query.andWhere).toHaveBeenCalledWith('at.agent_name = :agent', { agent: 'hermes' });
    expect(query.andWhere).toHaveBeenCalledWith('at.provider = :provider', { provider: 'openai' });
    expect(query.andWhere).toHaveBeenCalledWith("COALESCE(at.auth_type, 'api_key') = :authType", {
      authType: 'api_key',
    });
  });

  it('reads nothing without a tenant', async () => {
    const { service, query } = setup([]);
    const overview = (await service.getOverview(null, 'openai/gpt-4o'))!;
    expect(overview.totals.attempts).toBe(0);
    expect(query.andWhere).toHaveBeenCalledWith('1 = 0', { tenantId: null });
  });
});

describe('ModelOverviewQueryDto', () => {
  const check = (raw: object) => validateSync(plainToInstance(ModelOverviewQueryDto, raw));
  it('takes a known range, a connection and a key', () => {
    expect(check({})).toHaveLength(0);
    expect(check({ range: '7d', connection: 'c1', agent: 'hermes' })).toHaveLength(0);
    expect(check({ range: '90d' })).toHaveLength(1);
    expect(check({ connection: 5 })).toHaveLength(1);
    expect(check({ provider: 'openai', auth_type: 'subscription' })).toHaveLength(0);
    expect(check({ auth_type: 'card' })).toHaveLength(1);
  });
});
