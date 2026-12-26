import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AgentLifecycleService } from './agent-lifecycle.service';
import { Agent } from '../../entities/agent.entity';
import { RoutingCacheService } from '../../routing/routing-core/routing-cache.service';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import { TenantTagsService } from '../../tags/tenant-tags.service';
import { ApiKeyGeneratorService } from '../../otlp/services/api-key.service';
import { ProviderService } from '../../routing/routing-core/provider.service';

describe('AgentLifecycleService', () => {
  const mockTenantTagsUpsert = jest.fn().mockResolvedValue(undefined);
  const mockForgetUnused = jest.fn().mockResolvedValue(undefined);
  let service: AgentLifecycleService;
  let mockAgentGetOne: jest.Mock;
  let mockTransaction: jest.Mock;
  let mockAgentCreateQueryBuilder: jest.Mock;
  let mockRoutingInvalidate: jest.Mock;
  let mockOtlpClearCache: jest.Mock;
  let mockOnboardAgent: jest.Mock;
  let mockGetProviders: jest.Mock;
  let mockEnableProviderForAgent: jest.Mock;

  beforeEach(async () => {
    mockTransaction = jest
      .fn()
      .mockImplementation(async (cb: (...args: unknown[]) => unknown) => cb());

    mockAgentGetOne = jest.fn().mockResolvedValue(null);
    mockRoutingInvalidate = jest.fn();
    mockOtlpClearCache = jest.fn();
    mockOnboardAgent = jest.fn();
    mockGetProviders = jest.fn().mockResolvedValue([{ id: 'prov-1' }, { id: 'prov-2' }]);
    mockEnableProviderForAgent = jest.fn().mockResolvedValue(undefined);

    const mockAgentQb = {
      select: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getOne: mockAgentGetOne,
      getMany: jest.fn().mockResolvedValue([]),
    };

    mockAgentCreateQueryBuilder = jest.fn().mockReturnValue(mockAgentQb);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentLifecycleService,
        {
          provide: getRepositoryToken(Agent),
          useValue: {
            createQueryBuilder: mockAgentCreateQueryBuilder,
          },
        },
        {
          provide: DataSource,
          useValue: { transaction: mockTransaction },
        },
        {
          provide: RoutingCacheService,
          useValue: { invalidateAgent: mockRoutingInvalidate, invalidateTenant: jest.fn() },
        },
        {
          provide: TenantTagsService,
          useValue: { upsert: mockTenantTagsUpsert, forgetUnusedAfterWrite: mockForgetUnused },
        },
        {
          provide: AgentKeyAuthGuard,
          useValue: { clearCache: mockOtlpClearCache },
        },
        { provide: ApiKeyGeneratorService, useValue: { onboardAgent: mockOnboardAgent } },
        {
          provide: ProviderService,
          useValue: {
            getProviders: mockGetProviders,
            enableProviderForAgent: mockEnableProviderForAgent,
          },
        },
      ],
    }).compile();

    service = module.get<AgentLifecycleService>(AgentLifecycleService);
  });

  describe('findAgentInfo', () => {
    it('returns agent metadata when found', async () => {
      mockAgentGetOne.mockResolvedValueOnce({
        id: 'agent-id-1',
        name: 'bot-1',
        display_name: 'Bot One',
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        tags: { team: 'growth' },
      });

      const result = await service.findAgentInfo('user-1', 'bot-1');
      expect(result).toEqual({
        agent_name: 'bot-1',
        display_name: 'Bot One',
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        tags: { team: 'growth' },
      });
    });

    it('falls back display_name to agent name when null', async () => {
      mockAgentGetOne.mockResolvedValueOnce({
        id: 'agent-id-1',
        name: 'bot-1',
        display_name: null,
        agent_category: null,
        agent_platform: null,
      });

      const result = await service.findAgentInfo('user-1', 'bot-1');
      expect(result?.display_name).toBe('bot-1');
      expect(result?.agent_category).toBeNull();
      expect(result?.agent_platform).toBeNull();
      expect(result?.tags).toEqual({});
    });

    it('returns null when agent not found', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);
      const result = await service.findAgentInfo('user-1', 'nonexistent');
      expect(result).toBeNull();
    });
  });

  describe('updateKey', () => {
    let manager: { createQueryBuilder: jest.Mock; getRepository: jest.Mock; query: jest.Mock };
    let updateQb: Record<string, jest.Mock>;
    let lockQb: Record<string, jest.Mock>;
    let lockGetOne: jest.Mock;

    beforeEach(() => {
      mockTenantTagsUpsert.mockClear();
      mockForgetUnused.mockClear();
      updateQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({}),
      };
      lockGetOne = jest.fn().mockResolvedValue(null);
      lockQb = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: lockGetOne,
      };
      manager = {
        createQueryBuilder: jest.fn().mockReturnValue(updateQb),
        getRepository: jest.fn().mockReturnValue({ createQueryBuilder: () => lockQb }),
        query: jest.fn().mockResolvedValue(undefined),
      };
      mockTransaction.mockImplementation(async (cb: (m: unknown) => unknown) => cb(manager));
    });

    const agent = {
      id: 'agent-id-1',
      name: 'bot-1',
      tenant_id: 'tenant-1',
      agent_platform: 'openclaw',
      tags: { team: 'growth' },
    };

    it('reads the key FOR UPDATE inside the transaction and writes the tags sent, trimmed', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      const saved = await service.updateKey('tenant-1', 'bot-1', {
        tags: { team: ' data ', project: 'demo' },
      });
      expect(saved).toEqual({ tags: { team: 'data', project: 'demo' }, tagsChanged: true });
      expect(lockQb.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(updateQb.set).toHaveBeenCalledWith({ tags: { team: 'data', project: 'demo' } });
      expect(updateQb.where).toHaveBeenCalledWith('id = :id', { id: 'agent-id-1' });
      expect(mockTenantTagsUpsert).toHaveBeenCalledWith(
        'tenant-1',
        { team: 'data', project: 'demo' },
        manager,
      );
    });

    it('throws NotFoundException for an unknown key or no tenant', async () => {
      await expect(service.updateKey('tenant-1', 'nope', { tags: {} })).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.updateKey(null, 'nope', { tags: {} })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('renames, changes the platform and saves tags in one transaction', async () => {
      lockGetOne.mockResolvedValueOnce(agent).mockResolvedValueOnce(null);
      const saved = await service.updateKey('tenant-1', 'bot-1', {
        rename: { name: 'bot-2', displayName: 'Bot 2' },
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        tags: { team: 'data' },
      });
      // The platform is a column of its own: it never writes a tag.
      expect(saved).toEqual({ tags: { team: 'data' }, tagsChanged: true });
      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(updateQb.set).toHaveBeenCalledWith({ name: 'bot-2', display_name: 'Bot 2' });
      expect(updateQb.set).toHaveBeenCalledWith({ agent_name: 'bot-2' });
      expect(updateQb.set).toHaveBeenCalledWith({
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        tags: { team: 'data' },
      });
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE notification_logs'),
        ['bot-2', 'tenant-1'],
      );
    });

    it('renames every denormalised copy of the name within the tenant only', async () => {
      lockGetOne.mockResolvedValueOnce(agent).mockResolvedValueOnce(null);
      await service.updateKey('tenant-1', 'bot-1', {
        rename: { name: 'bot-2', displayName: 'Bot 2' },
      });
      const tables = updateQb.update.mock.calls.map((c: unknown[]) => c[0]);
      expect(tables).toEqual(['agents', 'agent_messages', 'requests', 'notification_rules']);
      const scoped = updateQb.where.mock.calls.filter(
        (c: unknown[]) => typeof c[0] === 'string' && (c[0] as string).includes('tenant_id'),
      );
      expect(scoped).toHaveLength(3);
      for (const call of scoped) {
        expect(call[1]).toEqual({ tenantId: 'tenant-1', currentName: 'bot-1' });
      }
      // Only key rules follow a rename: a tag rule targets its pair.
      expect(scoped[2][0]).toContain("target_type = 'agent'");
    });

    it('changes the platform alone without touching the tags', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      const saved = await service.updateKey('tenant-1', 'bot-1', { agent_platform: 'hermes' });
      expect(saved).toEqual({ tags: { team: 'growth' }, tagsChanged: false });
      expect(updateQb.set).toHaveBeenCalledWith({ agent_platform: 'hermes' });
      expect(mockTenantTagsUpsert).not.toHaveBeenCalled();
      expect(mockForgetUnused).toHaveBeenCalledWith('tenant-1', []);
    });

    it('refuses a rename onto a taken name inside the transaction', async () => {
      lockGetOne.mockResolvedValueOnce(agent).mockResolvedValueOnce({ id: 'other' });
      await expect(
        service.updateKey('tenant-1', 'bot-1', {
          rename: { name: 'taken', displayName: 'Taken' },
        }),
      ).rejects.toThrow(ConflictException);
      expect(updateQb.execute).not.toHaveBeenCalled();
    });

    it('updates only the display name when the slug is unchanged', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      await service.updateKey('tenant-1', 'bot-1', {
        rename: { name: 'bot-1', displayName: 'Bot One' },
      });
      expect(updateQb.set).toHaveBeenCalledTimes(1);
      expect(updateQb.set).toHaveBeenCalledWith({ display_name: 'Bot One' });
    });

    it.each([
      [{ tags: null }, 'tags: Tags must be an object of name: value pairs.'],
      [
        { tags: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`n${i}`, 'v'])) },
        'tags: A key holds at most 100 tags, and this one would hold 101.',
      ],
    ])(
      'refuses bad tags with a 400 before the rename and writes nothing',
      async (fields, message) => {
        lockGetOne.mockResolvedValueOnce(agent);
        await expect(
          service.updateKey('tenant-1', 'bot-1', {
            rename: { name: 'bot-2', displayName: 'Bot 2' },
            ...(fields as object),
          }),
        ).rejects.toThrow(new BadRequestException(message));
        expect(updateQb.execute).not.toHaveBeenCalled();
        expect(manager.query).not.toHaveBeenCalled();
      },
    );

    it('writes nothing when nothing changes, and answers an empty map for a key without tags', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      await expect(service.updateKey('tenant-1', 'bot-1', {})).resolves.toEqual({
        tags: agent.tags,
        tagsChanged: false,
      });
      lockGetOne.mockResolvedValueOnce({ ...agent, tags: null });
      await expect(service.updateKey('tenant-1', 'bot-1', {})).resolves.toEqual({
        tags: {},
        tagsChanged: false,
      });
      expect(updateQb.execute).not.toHaveBeenCalled();
    });

    it('adds and removes tags on the locked map, and remembers only the pairs set', async () => {
      lockGetOne.mockResolvedValueOnce({ ...agent, tags: { team: 'growth', env: 'prod' } });
      const saved = await service.updateKey('tenant-1', 'bot-1', {
        setTags: { project: ' web ', env: 'prod' },
        unsetTags: ['team'],
      });
      expect(saved).toEqual({ tags: { env: 'prod', project: 'web' }, tagsChanged: true });
      expect(updateQb.set).toHaveBeenCalledWith({ tags: { env: 'prod', project: 'web' } });
      expect(mockTenantTagsUpsert).toHaveBeenCalledWith(
        'tenant-1',
        { project: 'web', env: 'prod' },
        manager,
      );
      expect(mockForgetUnused).toHaveBeenCalledWith('tenant-1', [['team', 'growth']]);
    });

    it('forgets the replaced pairs only after the transaction committed', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      let inTransaction = false;
      mockTransaction.mockImplementationOnce(async (cb: (m: unknown) => unknown) => {
        inTransaction = true;
        try {
          return await cb(manager);
        } finally {
          inTransaction = false;
        }
      });
      mockForgetUnused.mockImplementationOnce(async () => {
        expect(inTransaction).toBe(false);
        expect(updateQb.execute).toHaveBeenCalled();
      });
      await service.updateKey('tenant-1', 'bot-1', { tags: { team: 'data' } });
      expect(mockForgetUnused).toHaveBeenCalledWith('tenant-1', [['team', 'growth']]);
    });

    it('answers tagsChanged false when set_tags leaves the map as it was', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      await expect(
        service.updateKey('tenant-1', 'bot-1', { setTags: { team: 'growth' } }),
      ).resolves.toEqual({ tags: { team: 'growth' }, tagsChanged: false });
    });

    it('refuses set_tags that would take the key past the ceiling, writing nothing', async () => {
      const full = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`n${i}`, 'v']));
      lockGetOne.mockResolvedValueOnce({ ...agent, tags: full });
      await expect(
        service.updateKey('tenant-1', 'bot-1', { setTags: { extra: 'v' } }),
      ).rejects.toThrow(
        new BadRequestException('Key "bot-1" would hold 101 tags. A key holds at most 100.'),
      );
      expect(updateQb.execute).not.toHaveBeenCalled();
    });
  });

  describe('ensureDefaultKey', () => {
    let tenantLock: { setLock: jest.Mock; where: jest.Mock; getOne: jest.Mock };
    let agentCount: { where: jest.Mock; andWhere: jest.Mock; getCount: jest.Mock };
    let manager: { getRepository: jest.Mock };

    beforeEach(() => {
      tenantLock = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue({ id: 'tenant-1' }),
      };
      agentCount = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest.fn().mockResolvedValue(0),
      };
      manager = {
        getRepository: jest
          .fn()
          .mockReturnValueOnce({ createQueryBuilder: () => tenantLock })
          .mockReturnValueOnce({ createQueryBuilder: () => agentCount }),
      };
      mockTransaction.mockImplementation(async (cb: (m: unknown) => unknown) => cb(manager));
      mockOnboardAgent.mockResolvedValue({
        tenantId: 'tenant-1',
        agentId: 'agent-default',
        apiKey: 'mnfst_secret',
        tags: {},
      });
    });

    it('creates the key "default" with its secret, inside the locked transaction', async () => {
      const created = await service.ensureDefaultKey('tenant-1', 'user-1');
      expect(created).toEqual({
        agent: {
          id: 'agent-default',
          name: 'default',
          display_name: 'default',
          agent_category: null,
          agent_platform: null,
          tags: {},
        },
        apiKey: 'mnfst_secret',
      });
      expect(tenantLock.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(tenantLock.where).toHaveBeenCalledWith('t.id = :tenantId', { tenantId: 'tenant-1' });
      expect(agentCount.andWhere).toHaveBeenCalledWith('a.is_playground = false');
      expect(mockOnboardAgent).toHaveBeenCalledWith(
        {
          tenantId: 'tenant-1',
          ownerUserId: 'user-1',
          agentName: 'default',
          displayName: 'default',
          recordMessages: true,
          tags: {},
        },
        manager,
      );
      expect(mockGetProviders).toHaveBeenCalledWith('tenant-1');
      expect(mockEnableProviderForAgent.mock.calls).toEqual([
        ['agent-default', 'prov-1', manager],
        ['agent-default', 'prov-2', manager],
      ]);
      expect(mockRoutingInvalidate).toHaveBeenCalledWith('agent-default');
    });

    it('creates nothing when the tenant has, or had, a key besides the Playground (C10)', async () => {
      agentCount.getCount.mockResolvedValueOnce(1);
      await expect(service.ensureDefaultKey('tenant-1', null)).resolves.toBeNull();
      expect(mockOnboardAgent).not.toHaveBeenCalled();
      expect(mockEnableProviderForAgent).not.toHaveBeenCalled();
      expect(mockRoutingInvalidate).not.toHaveBeenCalled();
    });
  });

  describe('deleteAgent', () => {
    let lockQb: Record<string, jest.Mock>;
    let updateQb: Record<string, jest.Mock>;
    let execute: jest.Mock;

    /** The delete transaction: the key is locked through getRepository, then updated. */
    function deleteTransaction(locked: Record<string, unknown> | null) {
      execute = jest.fn().mockResolvedValue({});
      lockQb = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(locked),
      };
      updateQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute,
      };
      mockTransaction.mockImplementation(async (cb: (...args: unknown[]) => unknown) =>
        cb({
          getRepository: () => ({ createQueryBuilder: () => lockQb }),
          createQueryBuilder: () => updateQb,
        }),
      );
    }

    beforeEach(() => mockForgetUnused.mockClear());

    it('locks the key, soft-deletes it, disables its API keys, and invalidates caches', async () => {
      deleteTransaction({ id: 'agent-id-1', name: 'my-agent', tenant_id: 'tenant-1' });

      await service.deleteAgent('tenant-1', 'my-agent');

      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(lockQb.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(lockQb.andWhere).toHaveBeenCalledWith('a.is_playground = false');
      const updateCalls = updateQb.update.mock.calls.map((c: unknown[]) => c[0]);
      expect(updateCalls).toEqual(['agents', 'agent_api_keys']);

      const agentSet = updateQb.set.mock.calls[0][0] as Record<string, unknown>;
      expect(agentSet['is_active']).toBe(false);
      expect((agentSet['deleted_at'] as () => string)()).toBe('NOW()');
      expect(updateQb.set.mock.calls[1][0]).toEqual({ is_active: false });
      expect(updateQb.where).toHaveBeenCalledWith('agent_id = :id', { id: 'agent-id-1' });

      expect(mockRoutingInvalidate).toHaveBeenCalledWith('agent-id-1');
      expect(mockOtlpClearCache).toHaveBeenCalledTimes(1);
      expect(mockForgetUnused).toHaveBeenCalledWith('tenant-1', []);
    });

    it('forgets the tags the locked row had, after the delete committed', async () => {
      deleteTransaction({
        id: 'agent-id-1',
        name: 'my-agent',
        tenant_id: 'tenant-1',
        tags: { team: 'growth' },
      });
      let inTransaction = false;
      mockTransaction.mockImplementationOnce(async (cb: (...args: unknown[]) => unknown) => {
        inTransaction = true;
        try {
          return await cb({
            getRepository: () => ({ createQueryBuilder: () => lockQb }),
            createQueryBuilder: () => updateQb,
          });
        } finally {
          inTransaction = false;
        }
      });
      mockForgetUnused.mockImplementationOnce(async () => {
        expect(inTransaction).toBe(false);
        expect(execute).toHaveBeenCalledTimes(2);
      });
      await service.deleteAgent('tenant-1', 'my-agent');
      expect(mockForgetUnused).toHaveBeenCalledWith('tenant-1', [['team', 'growth']]);
    });

    it('throws NotFoundException and skips cache invalidation when the key is missing', async () => {
      deleteTransaction(null);

      await expect(service.deleteAgent('tenant-1', 'nonexistent')).rejects.toThrow(
        NotFoundException,
      );
      expect(execute).not.toHaveBeenCalled();
      expect(mockRoutingInvalidate).not.toHaveBeenCalled();
      expect(mockOtlpClearCache).not.toHaveBeenCalled();
      expect(mockForgetUnused).not.toHaveBeenCalled();
    });

    it('throws NotFoundException without a transaction when there is no tenant', async () => {
      await expect(service.deleteAgent(null, 'my-agent')).rejects.toThrow(NotFoundException);
      expect(mockTransaction).not.toHaveBeenCalled();
    });
  });

  describe('playground agent protection', () => {
    it('cannot delete a playground agent: the lock excludes is_playground=true rows', async () => {
      const lock = {
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      };
      mockTransaction.mockImplementation(async (cb: (...args: unknown[]) => unknown) =>
        cb({ getRepository: () => ({ createQueryBuilder: () => lock }) }),
      );

      await expect(service.deleteAgent('tenant-1', 'playground')).rejects.toThrow(
        NotFoundException,
      );
      expect(lock.andWhere).toHaveBeenCalledWith('a.is_playground = false');
    });

    it('applies is_playground = false filter in findAgentByUser', async () => {
      const mockAndWhere = jest.fn().mockReturnThis();
      const mockQb = {
        select: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: mockAndWhere,
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
        getMany: jest.fn().mockResolvedValue([]),
      };
      mockAgentCreateQueryBuilder.mockReturnValueOnce(mockQb);

      await service.findAgentInfo('user-1', 'playground');

      const andWhereCalls = mockAndWhere.mock.calls.map((c: unknown[]) => c[0]);
      expect(andWhereCalls).toContain('a.is_playground = false');
    });
  });
});
