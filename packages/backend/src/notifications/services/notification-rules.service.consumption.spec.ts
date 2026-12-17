import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationRulesService } from './notification-rules.service';
import { TenantTagsService } from '../../tags/tenant-tags.service';
import { LimitConsumptionQueries } from './limit-consumption-queries';
import { NotificationRule } from '../../entities/notification-rule.entity';
import { NotificationLog } from '../../entities/notification-log.entity';
import { AgentMessage } from '../../entities/agent-message.entity';
import { Agent } from '../../entities/agent.entity';
import { Tenant } from '../../entities/tenant.entity';

describe('NotificationRulesService.getConsumption', () => {
  let service: NotificationRulesService;
  let messageRepo: { createQueryBuilder: jest.Mock };
  let agentRepo: { createQueryBuilder: jest.Mock };
  let agentQb: Record<string, jest.Mock>;

  const makeQb = <T>(rawOne: T | null = null) => {
    const qb: Record<string, jest.Mock> = {};
    qb.select = jest.fn().mockReturnValue(qb);
    qb.addSelect = jest.fn().mockReturnValue(qb);
    qb.where = jest.fn().mockReturnValue(qb);
    qb.andWhere = jest.fn().mockReturnValue(qb);
    qb.groupBy = jest.fn().mockReturnValue(qb);
    qb.innerJoin = jest.fn().mockReturnValue(qb);
    qb.getRawOne = jest.fn().mockResolvedValue(rawOne);
    qb.getRawMany = jest.fn().mockResolvedValue([]);
    qb.getOne = jest.fn().mockResolvedValue(rawOne);
    return qb;
  };

  beforeEach(async () => {
    messageRepo = { createQueryBuilder: jest.fn().mockReturnValue(makeQb()) };
    // The key resolves to a live row unless a test says otherwise.
    agentQb = makeQb({ id: 'agent-uuid' });
    agentRepo = { createQueryBuilder: jest.fn().mockReturnValue(agentQb) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationRulesService,
        LimitConsumptionQueries,
        { provide: TenantTagsService, useValue: {} },
        {
          provide: getRepositoryToken(NotificationRule),
          useValue: {
            find: jest.fn(),
            findOneBy: jest.fn(),
            insert: jest.fn(),
            update: jest.fn(),
            delete: jest.fn(),
            count: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(NotificationLog),
          useValue: { createQueryBuilder: jest.fn().mockReturnValue(makeQb()) },
        },
        { provide: getRepositoryToken(AgentMessage), useValue: messageRepo },
        { provide: getRepositoryToken(Agent), useValue: agentRepo },
        { provide: getRepositoryToken(Tenant), useValue: {} },
      ],
    }).compile();

    service = module.get(NotificationRulesService);
  });

  it('sums input+output tokens for tokens metric', async () => {
    const qb = makeQb({ total: '12345' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      't1',
      'a1',
      'tokens',
      '2026-02-17 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(12345);
    expect(qb.select).toHaveBeenCalledWith(
      expect.stringContaining('SUM(at.input_tokens + at.output_tokens)'),
      'total',
    );
  });

  it('sums cost_usd for cost metric', async () => {
    const qb = makeQb({ total: '3.45' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      't1',
      'a1',
      'cost',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(3.45);
    expect(qb.select).toHaveBeenCalledWith(expect.stringContaining('SUM(at.cost_usd)'), 'total');
  });

  it('returns 0 when no rows match', async () => {
    messageRepo.createQueryBuilder.mockReturnValueOnce(makeQb(null));

    const result = await service.getConsumption('t1', 'a1', 'tokens', '', '');
    expect(result).toBe(0);
  });

  it('returns exact cost value for cost metric (boundary equality)', async () => {
    const qb = makeQb({ total: '50.00' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      't1',
      'a1',
      'cost',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(50);
    expect(qb.select).toHaveBeenCalledWith(expect.stringContaining('SUM(at.cost_usd)'), 'total');
  });

  it('returns exact cost value when SUM returns a numeric (not string) at threshold boundary', async () => {
    const qb = makeQb({ total: 10 });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      't1',
      'a1',
      'cost',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(10);
    expect(Number.isFinite(result)).toBe(true);
  });

  it('does not round sub-cent floating-point values away from the threshold', async () => {
    // 10.000001 is just above a $10 threshold; ensure we return exactly that, not 10.
    const qb = makeQb({ total: '10.000001' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      't1',
      'a1',
      'cost',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(10.000001);
    expect(result > 10).toBe(true);
  });

  it('returns a value just under threshold without snapping to it', async () => {
    // 9.999999 is just below $10; must NOT round up to 10 (would falsely trigger an alert).
    const qb = makeQb({ total: '9.999999' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      't1',
      'a1',
      'cost',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(9.999999);
    expect(result < 10).toBe(true);
  });

  it('resolves the live key in the tenant first, then filters on its id', async () => {
    const qb = makeQb({ total: '0' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    await service.getConsumption(
      'tenant-A',
      'agent-1',
      'cost',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(agentQb.where).toHaveBeenCalledWith('a.tenant_id = :tenantId', {
      tenantId: 'tenant-A',
    });
    expect(agentQb.andWhere).toHaveBeenCalledWith('a.name = :agentName', { agentName: 'agent-1' });
    expect(agentQb.andWhere).toHaveBeenCalledWith('a.deleted_at IS NULL');
    expect(qb.where).toHaveBeenCalledWith('at.tenant_id = :tenantId', { tenantId: 'tenant-A' });
    // No correlated subquery: the key id is a parameter, so Postgres can OR two index scans.
    expect(qb.andWhere).toHaveBeenCalledWith(
      '(at.agent_id = :agentId OR (at.agent_id IS NULL AND at.agent_name = :agentName))',
      { agentId: 'agent-uuid', agentName: 'agent-1' },
    );
    const sql = qb.andWhere.mock.calls.map((c) => String(c[0])).join(' ');
    expect(sql).not.toContain('SELECT');
  });

  it('counts only the rows recorded by name when the key no longer exists', async () => {
    agentQb.getOne.mockResolvedValueOnce(null);
    const qb = makeQb({ total: '42' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const result = await service.getConsumption(
      'tenant-A',
      'agent-1',
      'tokens',
      '2026-02-01 00:00:00',
      '2026-02-17 14:00:00',
    );

    expect(result).toBe(42);
    expect(qb.andWhere).toHaveBeenCalledWith(
      '(at.agent_id IS NULL AND at.agent_name = :agentName)',
      { agentName: 'agent-1' },
    );
  });

  it('passes the period boundaries as inclusive-start, exclusive-end', async () => {
    const qb = makeQb({ total: '0' });
    messageRepo.createQueryBuilder.mockReturnValueOnce(qb);

    await service.getConsumption('t1', 'a1', 'cost', '2026-02-01 00:00:00', '2026-02-17 14:00:00');

    expect(qb.andWhere).toHaveBeenCalledWith('at.timestamp >= :periodStart', {
      periodStart: '2026-02-01 00:00:00',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('at.timestamp < :periodEnd', {
      periodEnd: '2026-02-17 14:00:00',
    });
  });
});
