import type { Repository } from 'typeorm';
import { settlePendingWork } from '../common/utils/pending-work';
import type { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import type { McpToolCall } from '../entities/mcp-tool-call.entity';
import { McpToolCallsService } from './mcp-tool-calls.service';

function setup(rows: unknown[] = []) {
  const qb: Record<string, jest.Mock> = {};
  for (const method of [
    'innerJoin',
    'leftJoin',
    'select',
    'addSelect',
    'where',
    'andWhere',
    'orderBy',
    'addOrderBy',
    'limit',
  ]) {
    qb[method] = jest.fn(() => qb);
  }
  qb['getRawMany'] = jest.fn().mockResolvedValue(rows);
  const repo = { insert: jest.fn().mockResolvedValue(undefined), createQueryBuilder: () => qb };
  const bus = { emit: jest.fn() };
  const service = new McpToolCallsService(
    repo as unknown as Repository<McpToolCall>,
    bus as unknown as IngestEventBusService,
  );
  return { qb, repo, bus, service };
}

const call = {
  tenantId: 't1',
  agentId: 'a1',
  serverId: 's1',
  serverSlug: 'demo',
  tool: 'add\0',
  status: 'failed' as const,
  startedAt: Date.now(),
};

describe('McpToolCallsService', () => {
  it('writes a call with its error scrubbed, then tells open dashboards', async () => {
    const { repo, bus, service } = setup();
    service.record({ ...call, error: 'sent Bearer abcdefghijkl' });
    service.record({ ...call, status: 'success' });
    await settlePendingWork(1000);
    expect(repo.insert.mock.calls[0][0]).toMatchObject({
      tenant_id: 't1',
      tool: 'add',
      error: 'sent Bearer [REDACTED]',
      duration_ms: expect.any(Number),
    });
    expect(repo.insert.mock.calls[1][0].error).toBeNull();
    expect(bus.emit).toHaveBeenCalledWith('t1', 'mcp');
  });

  it('only logs a failed write', async () => {
    const { repo, bus, service } = setup();
    const warn = jest.spyOn(service['logger'], 'warn').mockImplementation();
    repo.insert.mockRejectedValue(new Error('db down'));
    service.record(call);
    await settlePendingWork(1000);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
    expect(bus.emit).not.toHaveBeenCalled();
  });

  it('pages newest first, scoped to the tenant', async () => {
    const row = (id: string) => ({ id, timestamp: new Date('2027-01-02T10:00:00.123Z') });
    const { qb, service } = setup([row('b'), row('a')]);
    const page = await service.list('t1', { limit: 1 });
    expect(page).toEqual({
      items: [{ id: 'b', timestamp: '2027-01-02T10:00:00.123Z' }],
      next_cursor: '2027-01-02T10:00:00.123Z|b',
    });
    expect(qb['where']).toHaveBeenCalledWith('c.tenant_id = :tenantId', { tenantId: 't1' });
    expect(qb['andWhere']).not.toHaveBeenCalled();
    expect(qb['orderBy']).toHaveBeenCalledWith('c.timestamp', 'DESC');
    expect(qb['addOrderBy']).toHaveBeenCalledWith('c.id', 'DESC');

    await service.list('t1', {
      agent_name: 'k',
      server_id: 's1',
      status: 'failed',
      cursor: page.next_cursor!,
    });
    expect(qb['limit']).toHaveBeenLastCalledWith(51);
    expect(qb['andWhere'].mock.calls).toEqual([
      ['a.name = :agentName AND a.deleted_at IS NULL', { agentName: 'k' }],
      ['c.mcp_server_id = :serverId', { serverId: 's1' }],
      ['c.status = :status', { status: 'failed' }],
      [
        '(c.timestamp, c.id) < (:timestamp::timestamptz, :id)',
        { timestamp: '2027-01-02T10:00:00.123Z', id: 'b' },
      ],
    ]);
  });

  it('answers nothing without a tenant, and refuses a made-up cursor', async () => {
    const { service } = setup();
    expect(await service.list(null, {})).toEqual({ items: [], next_cursor: null });
    for (const cursor of ['x', 'x|y']) {
      await expect(service.list('t1', { cursor })).rejects.toThrow('Invalid cursor');
    }
  });
});
