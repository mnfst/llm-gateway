import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In } from 'typeorm';
import { LimitConsumptionQueries } from './limit-consumption-queries';
import { NotificationRulesService, resolveRuleTarget } from './notification-rules.service';
import { NotificationRule } from '../../entities/notification-rule.entity';
import { NotificationLog } from '../../entities/notification-log.entity';
import { AgentMessage } from '../../entities/agent-message.entity';
import { Agent } from '../../entities/agent.entity';
import { Tenant } from '../../entities/tenant.entity';
import { TenantTagsService } from '../../tags/tenant-tags.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('NotificationRulesService', () => {
  let service: NotificationRulesService;
  let ruleRepo: {
    createQueryBuilder: jest.Mock;
    find: jest.Mock;
    findOneBy: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    count: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let txManager: { getRepository: jest.Mock };
  let logRepo: { createQueryBuilder: jest.Mock };
  let messageRepo: { createQueryBuilder: jest.Mock };
  let agentRepo: { createQueryBuilder: jest.Mock };
  let tenantTags: { upsert: jest.Mock; forgetUnusedAfterWrite: jest.Mock };

  const makeQb = <T>(rawOne: T | null = null, rawMany: T[] = []) => {
    const qb: Record<string, jest.Mock> = {};
    qb.select = jest.fn().mockReturnValue(qb);
    qb.addSelect = jest.fn().mockReturnValue(qb);
    qb.where = jest.fn().mockReturnValue(qb);
    qb.andWhere = jest.fn().mockReturnValue(qb);
    qb.groupBy = jest.fn().mockReturnValue(qb);
    qb.innerJoin = jest.fn().mockReturnValue(qb);
    qb.getRawOne = jest.fn().mockResolvedValue(rawOne);
    qb.getRawMany = jest.fn().mockResolvedValue(rawMany);
    qb.getOne = jest.fn().mockResolvedValue(rawOne);
    qb.orderBy = jest.fn().mockReturnValue(qb);
    qb.addOrderBy = jest.fn().mockReturnValue(qb);
    qb.getMany = jest.fn().mockResolvedValue(rawMany);
    return qb;
  };

  beforeEach(async () => {
    ruleRepo = {
      createQueryBuilder: jest.fn().mockReturnValue(makeQb()),
      find: jest.fn().mockResolvedValue([]),
      findOneBy: jest.fn().mockResolvedValue(null),
      insert: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
      count: jest.fn().mockResolvedValue(0),
      manager: { transaction: jest.fn() },
    };
    // The rule insert and the tag pair upsert share one transaction.
    txManager = { getRepository: jest.fn().mockReturnValue(ruleRepo) };
    ruleRepo.manager.transaction.mockImplementation(async (cb: (m: unknown) => unknown) =>
      cb(txManager),
    );
    logRepo = { createQueryBuilder: jest.fn().mockReturnValue(makeQb()) };
    messageRepo = { createQueryBuilder: jest.fn().mockReturnValue(makeQb()) };
    agentRepo = { createQueryBuilder: jest.fn().mockReturnValue(makeQb()) };
    tenantTags = {
      upsert: jest.fn().mockResolvedValue(undefined),
      forgetUnusedAfterWrite: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationRulesService,
        LimitConsumptionQueries,
        { provide: getRepositoryToken(NotificationRule), useValue: ruleRepo },
        { provide: getRepositoryToken(NotificationLog), useValue: logRepo },
        { provide: getRepositoryToken(AgentMessage), useValue: messageRepo },
        { provide: getRepositoryToken(Agent), useValue: agentRepo },
        { provide: getRepositoryToken(Tenant), useValue: {} },
        { provide: TenantTagsService, useValue: tenantTags },
      ],
    }).compile();

    service = module.get(NotificationRulesService);
  });

  describe('listRules', () => {
    it('returns rules decorated with trigger counts', async () => {
      const rule = { id: 'r1', tenant_id: 't1', agent_name: 'a1' } as NotificationRule;
      ruleRepo.find.mockResolvedValueOnce([rule]);
      logRepo.createQueryBuilder.mockReturnValueOnce(
        makeQb(null, [{ rule_id: 'r1', trigger_count: '5' }]),
      );

      const result = await service.listRules('t1', 'a1');
      expect(result).toEqual([{ ...rule, trigger_count: 5 }]);
      expect(ruleRepo.find).toHaveBeenCalledWith({
        where: { tenant_id: 't1', target_type: 'agent', agent_name: 'a1' },
        order: { created_at: 'DESC' },
      });
    });

    it('returns empty array without querying when tenantId is null', async () => {
      const result = await service.listRules(null, 'a1');
      expect(result).toEqual([]);
      expect(ruleRepo.find).not.toHaveBeenCalled();
    });

    it('returns empty array when no rules exist (skips log lookup)', async () => {
      ruleRepo.find.mockResolvedValueOnce([]);

      const result = await service.listRules('t1', 'a1');
      expect(result).toEqual([]);
      expect(logRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('defaults missing trigger counts to zero', async () => {
      const rule = { id: 'r1', tenant_id: 't1', agent_name: 'a1' } as NotificationRule;
      ruleRepo.find.mockResolvedValueOnce([rule]);
      logRepo.createQueryBuilder.mockReturnValueOnce(makeQb(null, []));

      const result = await service.listRules('t1', 'a1');
      expect(result[0].trigger_count).toBe(0);
    });
  });

  describe('createRule', () => {
    it('resolves the agent and inserts a rule', async () => {
      agentRepo.createQueryBuilder.mockReturnValueOnce(
        makeQb({ id: 'agent-1', tenant_id: 'tenant-1' }),
      );
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'new-rule' } as NotificationRule);

      const result = await service.createRule('tenant-1', {
        agent_name: 'a1',
        metric_type: 'tokens',
        threshold: 50000,
        period: 'day',
      });

      expect(result).toEqual({ id: 'new-rule' });
      expect(ruleRepo.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          agent_id: 'agent-1',
          tenant_id: 'tenant-1',
          agent_name: 'a1',
          metric_type: 'tokens',
          threshold: 50000,
          period: 'day',
          action: 'notify',
          is_active: true,
        }),
      );
    });

    it('throws BadRequestException when agent not found', async () => {
      agentRepo.createQueryBuilder.mockReturnValueOnce(makeQb(null));

      await expect(
        service.createRule('tenant-1', {
          agent_name: 'unknown',
          metric_type: 'tokens',
          threshold: 100,
          period: 'hour',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when tenantId is null', async () => {
      await expect(
        service.createRule(null, {
          agent_name: 'a1',
          metric_type: 'tokens',
          threshold: 100,
          period: 'hour',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('uses provided action value', async () => {
      agentRepo.createQueryBuilder.mockReturnValueOnce(
        makeQb({ id: 'agent-1', tenant_id: 'tenant-1' }),
      );
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'new-rule' } as NotificationRule);

      await service.createRule('tenant-1', {
        agent_name: 'a1',
        metric_type: 'tokens',
        threshold: 1,
        period: 'hour',
        action: 'block',
      });

      expect(ruleRepo.insert).toHaveBeenCalledWith(expect.objectContaining({ action: 'block' }));
    });
  });

  describe('updateRule', () => {
    it('patches only the provided fields', async () => {
      ruleRepo.count.mockResolvedValueOnce(1);
      ruleRepo.findOneBy.mockResolvedValueOnce({
        id: 'r1',
        threshold: 200,
      } as NotificationRule);

      const result = await service.updateRule('tenant-1', 'r1', { threshold: 200 });
      expect(result?.threshold).toBe(200);
      expect(ruleRepo.update).toHaveBeenCalledWith(
        { id: 'r1' },
        expect.objectContaining({ threshold: 200, updated_at: expect.any(String) }),
      );
    });

    it('returns existing rule when no fields to update (skips UPDATE)', async () => {
      ruleRepo.count.mockResolvedValueOnce(1);
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', threshold: 100 } as NotificationRule);

      const result = await service.updateRule('tenant-1', 'r1', {});
      expect(result?.threshold).toBe(100);
      expect(ruleRepo.update).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when rule not owned', async () => {
      ruleRepo.count.mockResolvedValueOnce(0);

      await expect(service.updateRule('tenant-1', 'missing', { threshold: 1 })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws NotFoundException when tenantId is null', async () => {
      await expect(service.updateRule(null, 'r1', { threshold: 1 })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('updates action when provided', async () => {
      ruleRepo.count.mockResolvedValueOnce(1);
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', action: 'block' } as NotificationRule);

      const result = await service.updateRule('tenant-1', 'r1', { action: 'block' });
      expect(result?.action).toBe('block');
      expect(ruleRepo.update).toHaveBeenCalledWith(
        { id: 'r1' },
        expect.objectContaining({ action: 'block' }),
      );
    });
  });

  describe('deleteRule', () => {
    it('deletes the rule after ownership check', async () => {
      ruleRepo.findOneBy.mockResolvedValueOnce({
        id: 'r1',
        tenant_id: 'tenant-1',
        target_type: 'agent',
      } as NotificationRule);

      await service.deleteRule('tenant-1', 'r1');
      expect(ruleRepo.findOneBy).toHaveBeenCalledWith({ id: 'r1', tenant_id: 'tenant-1' });
      expect(ruleRepo.delete).toHaveBeenCalledWith({ id: 'r1' });
      expect(tenantTags.forgetUnusedAfterWrite).toHaveBeenCalledWith('tenant-1', []);
    });

    it('forgets the pair of a deleted tag rule when nothing else uses it', async () => {
      ruleRepo.findOneBy.mockResolvedValueOnce({
        id: 'r2',
        tenant_id: 'tenant-1',
        target_type: 'tag',
        tag_name: 'project',
        tag_value: 'web',
      } as NotificationRule);
      await service.deleteRule('tenant-1', 'r2');
      expect(tenantTags.forgetUnusedAfterWrite).toHaveBeenCalledWith('tenant-1', [
        ['project', 'web'],
      ]);
    });

    it('throws when not owned', async () => {
      ruleRepo.findOneBy.mockResolvedValueOnce(null);
      await expect(service.deleteRule('tenant-1', 'r1')).rejects.toThrow(NotFoundException);
      expect(ruleRepo.delete).not.toHaveBeenCalled();
    });

    it('throws when tenantId is null', async () => {
      await expect(service.deleteRule(null, 'r1')).rejects.toThrow(NotFoundException);
    });
  });

  // getConsumption tests live in notification-rules.service.consumption.spec.ts
  // (split to keep this file under 300 lines).

  describe('getAllActiveRules', () => {
    it('returns active notify+both rules', async () => {
      const rules = [{ id: 'r1', is_active: true, action: 'notify' }] as NotificationRule[];
      ruleRepo.find.mockResolvedValueOnce(rules);

      const result = await service.getAllActiveRules();
      expect(result).toEqual(rules);
      expect(ruleRepo.find).toHaveBeenCalledWith({
        where: { is_active: true, action: In(['notify', 'both']) },
      });
    });
  });

  describe('getActiveRulesForTenant', () => {
    it('returns active notify+both rules for a specific tenant', async () => {
      const rules = [{ id: 'r1' }] as NotificationRule[];
      ruleRepo.find.mockResolvedValueOnce(rules);

      const result = await service.getActiveRulesForTenant('t1');
      expect(result).toEqual(rules);
      expect(ruleRepo.find).toHaveBeenCalledWith({
        where: { tenant_id: 't1', is_active: true, action: In(['notify', 'both']) },
      });
    });
  });

  describe('getActiveBlockRules', () => {
    it('reads the key rules and the tag rules of the request in one query', async () => {
      const rules = [{ id: 'r1', action: 'block' }] as NotificationRule[];
      const qb = makeQb(null, rules);
      ruleRepo.createQueryBuilder.mockReturnValueOnce(qb);

      const result = await service.getActiveBlockRules('t1', 'a1', { project: 'demo' });
      expect(result).toEqual(rules);
      expect(qb.where).toHaveBeenCalledWith('nr.tenant_id = :tenantId', { tenantId: 't1' });
      expect(qb.andWhere).toHaveBeenCalledWith('nr.action IN (:...actions)', {
        actions: ['block', 'both'],
      });
      const [targets, params] = qb.andWhere.mock.calls[2];
      expect(targets).toContain(`(nr.target_type = 'agent' AND nr.agent_name = :agentName)`);
      expect(targets).toContain(
        `CAST(:tags AS jsonb) @> jsonb_build_object(nr.tag_name, nr.tag_value)`,
      );
      expect(params).toEqual({ agentName: 'a1', tags: '{"project":"demo"}' });
      expect(qb.orderBy).toHaveBeenCalledWith('nr.target_type', 'ASC');
    });

    it('reads only the key rules when the request carries no tag', async () => {
      const qb = makeQb(null, []);
      ruleRepo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.getActiveBlockRules('t1', 'a1');
      const [targets] = qb.andWhere.mock.calls[2];
      expect(targets).toBe(`((nr.target_type = 'agent' AND nr.agent_name = :agentName))`);
    });

    it('reads only the tag rules without a key name', async () => {
      const qb = makeQb(null, []);
      ruleRepo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.getActiveBlockRules('t1', undefined, { team: 'a' });
      const [targets] = qb.andWhere.mock.calls[2];
      expect(targets).not.toContain('nr.agent_name');
      expect(targets).toContain(`nr.target_type = 'tag'`);
    });

    it('runs no query with neither a key nor a tag', async () => {
      await expect(service.getActiveBlockRules('t1', undefined, {})).resolves.toEqual([]);
      expect(ruleRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('tag targets', () => {
    it('creates a tag rule without resolving an agent', async () => {
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'new' } as NotificationRule);
      await service.createRule('t1', {
        tag_name: 'project',
        tag_value: ' website ',
        metric_type: 'cost',
        threshold: 0.01,
        period: 'month',
      });
      expect(agentRepo.createQueryBuilder).not.toHaveBeenCalled();
      // The pair stays listed, so its tag page answers before any key carries it.
      expect(tenantTags.upsert).toHaveBeenCalledWith('t1', { project: 'website' }, txManager);
      expect(txManager.getRepository).toHaveBeenCalledWith(NotificationRule);
      expect(ruleRepo.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          tenant_id: 't1',
          target_type: 'tag',
          agent_id: null,
          agent_name: null,
          tag_name: 'project',
          tag_value: 'website',
          threshold: 0.01,
          action: 'notify',
        }),
      );
    });

    it('stores target_type agent on a key rule', async () => {
      agentRepo.createQueryBuilder.mockReturnValueOnce(makeQb({ id: 'agent-1', tenant_id: 't1' }));
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'new' } as NotificationRule);
      await service.createRule('t1', {
        agent_name: 'a1',
        metric_type: 'tokens',
        threshold: 1,
        period: 'day',
      });
      expect(ruleRepo.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          target_type: 'agent',
          agent_id: 'agent-1',
          agent_name: 'a1',
          tag_name: null,
          tag_value: null,
        }),
      );
      expect(tenantTags.upsert).not.toHaveBeenCalled();
    });

    it('remembers no pair when the rule insert fails', async () => {
      ruleRepo.insert.mockRejectedValueOnce(new Error('insert failed'));
      await expect(
        service.createRule('t1', {
          tag_name: 'project',
          tag_value: 'web',
          metric_type: 'cost',
          threshold: 1,
          period: 'day',
        }),
      ).rejects.toThrow('insert failed');
      expect(tenantTags.upsert).not.toHaveBeenCalled();
    });

    it.each(['\nweb', 'web\t', '\ufeffweb', 'web\u2028'])(
      'refuses the value %j as sent instead of trimming its edge away',
      async (tagValue) => {
        await expect(
          service.createRule('t1', {
            tag_name: 'project',
            tag_value: tagValue,
            metric_type: 'cost',
            threshold: 1,
            period: 'day',
          }),
        ).rejects.toThrow(BadRequestException);
        expect(ruleRepo.insert).not.toHaveBeenCalled();
      },
    );

    it('stores a value with a no-break space normalized', async () => {
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'new' } as NotificationRule);
      await service.createRule('t1', {
        tag_name: 'city',
        tag_value: 'Zu\u0308rich\u00a0',
        metric_type: 'cost',
        threshold: 1,
        period: 'day',
      });
      expect(ruleRepo.insert).toHaveBeenCalledWith(
        expect.objectContaining({ tag_value: 'Z\u00fcrich' }),
      );
    });

    it('refuses both targets, neither, half a pair and a bad pair', async () => {
      const base = { metric_type: 'cost' as const, threshold: 1, period: 'day' as const };
      await expect(
        service.createRule('t1', { ...base, agent_name: 'a1', tag_name: 'p', tag_value: 'v' }),
      ).rejects.toThrow('not both and not neither');
      await expect(service.createRule('t1', base)).rejects.toThrow('not both and not neither');
      await expect(service.createRule('t1', { ...base, tag_name: 'p' })).rejects.toThrow(
        'A tag limit needs both tag_name and tag_value.',
      );
      await expect(
        service.createRule('t1', { ...base, tag_name: 'Project', tag_value: 'v' }),
      ).rejects.toThrow('uppercase');
      await expect(
        service.createRule('t1', { ...base, tag_name: 'p', tag_value: '   ' }),
      ).rejects.toThrow(BadRequestException);
      expect(ruleRepo.insert).not.toHaveBeenCalled();
    });

    it('refuses a value with a comma, as a key tag does', () => {
      expect(() => resolveRuleTarget({ tag_name: 'odd', tag_value: 'a,b' })).toThrow(
        new BadRequestException('The value of "odd" contains a comma.'),
      );
    });

    it('refuses the platform filter key, which is no tag name', () => {
      expect(() => resolveRuleTarget({ tag_name: '@platform', tag_value: 'openclaw' })).toThrow(
        BadRequestException,
      );
    });

    it('answers a null target field with a 400, not a TypeError', () => {
      const missing = new BadRequestException('A tag limit needs both tag_name and tag_value.');
      expect(() => resolveRuleTarget({ tag_name: 'team', tag_value: null })).toThrow(missing);
      expect(() => resolveRuleTarget({ tag_name: null, tag_value: 'growth' })).toThrow(missing);
      expect(() => resolveRuleTarget({ agent_name: null })).toThrow(
        new BadRequestException('agent_name must be a string.'),
      );
    });

    it('trims the value', () => {
      expect(resolveRuleTarget({ tag_name: 'team', tag_value: ' growth ' })).toEqual({
        type: 'tag',
        tagName: 'team',
        tagValue: 'growth',
      });
    });

    it('refuses a tag rule without a tenant', async () => {
      await expect(
        service.createRule(null, {
          tag_name: 'p',
          tag_value: 'v',
          metric_type: 'cost',
          threshold: 1,
          period: 'day',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('refuses a token limit under 1 token, on create and on update', async () => {
      await expect(
        service.createRule('t1', {
          tag_name: 'p',
          tag_value: 'v',
          metric_type: 'tokens',
          threshold: 0.5,
          period: 'day',
        }),
      ).rejects.toThrow('A token limit is at least 1 token.');

      ruleRepo.count.mockResolvedValue(1);
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', metric_type: 'tokens' });
      await expect(service.updateRule('t1', 'r1', { threshold: 0.5 })).rejects.toThrow(
        'A token limit is at least 1 token.',
      );
      await expect(
        service.updateRule('t1', 'r1', { threshold: 0.5, metric_type: 'tokens' }),
      ).rejects.toThrow('A token limit is at least 1 token.');
      ruleRepo.findOneBy.mockResolvedValueOnce(null);
      await expect(service.updateRule('t1', 'r1', { threshold: 0.5 })).rejects.toThrow(
        'A token limit is at least 1 token.',
      );
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', metric_type: 'cost' });
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', threshold: 0.5 });
      await expect(service.updateRule('t1', 'r1', { threshold: 0.5 })).resolves.toEqual({
        id: 'r1',
        threshold: 0.5,
      });
    });

    it('checks the pair the rule has after an update that sends only metric_type (S6-V1)', async () => {
      ruleRepo.count.mockResolvedValue(1);
      // A $0.01 cost rule switched to tokens would be a 0.01-token limit.
      ruleRepo.findOneBy.mockResolvedValueOnce({
        id: 'r1',
        metric_type: 'cost',
        threshold: '0.010000',
      });
      await expect(service.updateRule('t1', 'r1', { metric_type: 'tokens' })).rejects.toThrow(
        'A token limit is at least 1 token.',
      );
      expect(ruleRepo.update).not.toHaveBeenCalled();

      // A $5 cost rule switched to tokens is a 5-token limit: accepted.
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', metric_type: 'cost', threshold: '5' });
      ruleRepo.findOneBy.mockResolvedValueOnce({ id: 'r1', metric_type: 'tokens' });
      await expect(service.updateRule('t1', 'r1', { metric_type: 'tokens' })).resolves.toEqual({
        id: 'r1',
        metric_type: 'tokens',
      });
      expect(ruleRepo.update).toHaveBeenCalledWith(
        { id: 'r1' },
        expect.objectContaining({ metric_type: 'tokens' }),
      );
    });

    it('reads no stored rule when the update cannot produce a token limit under 1', async () => {
      ruleRepo.count.mockResolvedValue(1);
      ruleRepo.findOneBy.mockResolvedValue({ id: 'r1' });
      await service.updateRule('t1', 'r1', { metric_type: 'cost' });
      await service.updateRule('t1', 'r1', { threshold: 3 });
      await service.updateRule('t1', 'r1', { metric_type: 'tokens', threshold: 2 });
      // One read per call: the getRule that returns the updated rule.
      expect(ruleRepo.findOneBy).toHaveBeenCalledTimes(3);
      await expect(
        service.updateRule('t1', 'r1', { metric_type: 'tokens', threshold: 0.2 }),
      ).rejects.toThrow('A token limit is at least 1 token.');
    });

    it('lists the rules of one tag pair', async () => {
      await service.listRules('t1', { tagName: 'project', tagValue: 'website' });
      expect(ruleRepo.find).toHaveBeenCalledWith({
        where: {
          tenant_id: 't1',
          target_type: 'tag',
          tag_name: 'project',
          tag_value: 'website',
        },
        order: { created_at: 'DESC' },
      });
    });

    it('lists every rule with no target', async () => {
      await service.listRules('t1');
      expect(ruleRepo.find).toHaveBeenCalledWith({
        where: { tenant_id: 't1' },
        order: { created_at: 'DESC' },
      });
    });

    it('sums the consumption of a tag pair over the period', async () => {
      const qb = makeQb({ total: '4.95' });
      messageRepo.createQueryBuilder.mockReturnValueOnce(qb);
      const total = await service.getTagConsumption(
        't1',
        'project',
        'website',
        'cost',
        '2026-12-01 00:00:00',
        '2027-01-01 00:00:00',
      );
      expect(total).toBe(4.95);
      expect(qb.select).toHaveBeenCalledWith('COALESCE(SUM(at.cost_usd), 0)', 'total');
      expect(qb.andWhere).toHaveBeenCalledWith('at.tags @> CAST(:tagPair AS jsonb)', {
        tagPair: '{"project":"website"}',
      });
      expect(qb.andWhere).toHaveBeenCalledWith(`at.tags <> '{}'::jsonb`);
    });

    it('sums tokens of a tag pair, and reads 0 when nothing matched', async () => {
      const qb = makeQb(null);
      messageRepo.createQueryBuilder.mockReturnValueOnce(qb);
      const total = await service.getTagConsumption('t1', 'p', 'v', 'tokens', 'a', 'b');
      expect(total).toBe(0);
      expect(qb.select).toHaveBeenCalledWith(
        'COALESCE(SUM(at.input_tokens + at.output_tokens), 0)',
        'total',
      );
    });
  });

  describe('listTagRulesForKey', () => {
    it('lists the tag rules whose pair the key carries, with trigger counts', async () => {
      const agentQb = makeQb({ id: 'agent-1', tags: { project: 'website' } });
      agentRepo.createQueryBuilder.mockReturnValueOnce(agentQb);
      const ruleQb = makeQb(null, [{ id: 'r9', target_type: 'tag' }]);
      ruleRepo.createQueryBuilder.mockReturnValueOnce(ruleQb);
      logRepo.createQueryBuilder.mockReturnValueOnce(
        makeQb(null, [{ rule_id: 'r9', trigger_count: '2' }]),
      );

      const result = await service.listTagRulesForKey('t1', 'demo-agent');
      expect(result).toEqual([{ id: 'r9', target_type: 'tag', trigger_count: 2 }]);
      expect(agentQb.select).toHaveBeenCalledWith(['a.id', 'a.tags']);
      const [where, params] = ruleQb.andWhere.mock.calls[1];
      expect(where).toBe(
        'CAST(:keyTags AS jsonb) @> jsonb_build_object(nr.tag_name, nr.tag_value)',
      );
      expect(params).toEqual({ keyTags: '{"project":"website"}' });
    });

    it('reads a null tag map as empty', async () => {
      agentRepo.createQueryBuilder.mockReturnValueOnce(makeQb({ id: 'agent-1', tags: null }));
      const ruleQb = makeQb(null, []);
      ruleRepo.createQueryBuilder.mockReturnValueOnce(ruleQb);
      await expect(service.listTagRulesForKey('t1', 'demo-agent')).resolves.toEqual([]);
      expect(ruleQb.andWhere.mock.calls[1][1]).toEqual({ keyTags: '{}' });
    });

    it('answers empty for an unknown key or no tenant', async () => {
      await expect(service.listTagRulesForKey('t1', 'ghost')).resolves.toEqual([]);
      await expect(service.listTagRulesForKey(null, 'ghost')).resolves.toEqual([]);
      expect(ruleRepo.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('getRule / getOwnedRule', () => {
    it('returns a rule by id', async () => {
      const rule = { id: 'r1' } as NotificationRule;
      ruleRepo.findOneBy.mockResolvedValueOnce(rule);

      const result = await service.getRule('r1');
      expect(result).toEqual(rule);
    });

    it('returns undefined when not found', async () => {
      ruleRepo.findOneBy.mockResolvedValueOnce(null);
      const result = await service.getRule('missing');
      expect(result).toBeUndefined();
    });

    it('getOwnedRule filters by tenant', async () => {
      const rule = { id: 'r1', tenant_id: 't1' } as NotificationRule;
      ruleRepo.findOneBy.mockResolvedValueOnce(rule);

      const result = await service.getOwnedRule('t1', 'r1');
      expect(result).toEqual(rule);
      expect(ruleRepo.findOneBy).toHaveBeenCalledWith({ id: 'r1', tenant_id: 't1' });
    });

    it('getOwnedRule returns undefined when tenantId is null', async () => {
      const result = await service.getOwnedRule(null, 'r1');
      expect(result).toBeUndefined();
      expect(ruleRepo.findOneBy).not.toHaveBeenCalled();
    });
  });
});
