import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AgentLifecycleService } from './agent-lifecycle.service';
import { Agent } from '../../entities/agent.entity';
import { RoutingCacheService } from '../../routing/routing-core/routing-cache.service';
import { AgentKeyAuthGuard } from '../../otlp/guards/agent-key-auth.guard';
import { TenantLabelsService } from '../../labels/tenant-labels.service';
import { ApiKeyGeneratorService } from '../../otlp/services/api-key.service';
import { ProviderService } from '../../routing/routing-core/provider.service';

describe('AgentLifecycleService', () => {
  const mockTenantLabelsUpsert = jest.fn().mockResolvedValue(undefined);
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
          provide: TenantLabelsService,
          useValue: { upsert: mockTenantLabelsUpsert },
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
        labels: { team: 'growth' },
        allowed_labels: { project: ['demo'] },
      });

      const result = await service.findAgentInfo('user-1', 'bot-1');
      expect(result).toEqual({
        agent_name: 'bot-1',
        display_name: 'Bot One',
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        labels: { team: 'growth' },
        allowed_labels: { project: ['demo'] },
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
    });

    it('returns null when agent not found', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);
      const result = await service.findAgentInfo('user-1', 'nonexistent');
      expect(result).toBeNull();
    });
  });

  describe('updateLabels and updateKey', () => {
    let manager: { createQueryBuilder: jest.Mock; getRepository: jest.Mock; query: jest.Mock };
    let updateQb: Record<string, jest.Mock>;
    let lockQb: Record<string, jest.Mock>;
    let lockGetOne: jest.Mock;

    beforeEach(() => {
      mockTenantLabelsUpsert.mockClear();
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
      labels: { team: 'growth' },
      allowed_labels: { project: ['demo', 'other'] },
    };

    it('reads the key FOR UPDATE inside the transaction and writes only the labels sent', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      const saved = await service.updateLabels('tenant-1', 'bot-1', {
        labels: { team: ' data ', project: 'demo' },
      });
      expect(saved).toEqual({
        labels: { team: 'data', project: 'demo' },
        allowed_labels: { project: ['demo', 'other'] },
      });
      expect(lockQb.setLock).toHaveBeenCalledWith('pessimistic_write');
      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(updateQb.set).toHaveBeenCalledWith({ labels: { team: 'data', project: 'demo' } });
      expect(updateQb.where).toHaveBeenCalledWith('id = :id', { id: 'agent-id-1' });
      expect(mockTenantLabelsUpsert).toHaveBeenCalledWith(
        'tenant-1',
        { team: 'data', project: 'demo' },
        manager,
      );
    });

    it('saves a restriction alone, writes only allowed_labels and leaves tenant labels alone', async () => {
      lockGetOne.mockResolvedValueOnce({ ...agent, labels: null, allowed_labels: null });
      const saved = await service.updateLabels('tenant-1', 'bot-1', {
        allowed_labels: { project: [' demo '] },
      });
      expect(saved).toEqual({ labels: {}, allowed_labels: { project: ['demo'] } });
      expect(updateQb.set).toHaveBeenCalledWith({ allowed_labels: { project: ['demo'] } });
      expect(mockTenantLabelsUpsert).not.toHaveBeenCalled();
    });

    it('refuses a key label outside its allowed values (C5) and writes nothing', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      await expect(
        service.updateLabels('tenant-1', 'bot-1', { labels: { project: 'hack' } }),
      ).rejects.toThrow(
        new BadRequestException(
          'Key "bot-1" carries project: hack, but hack is not among the allowed values of project: demo, other.',
        ),
      );
      expect(updateQb.execute).not.toHaveBeenCalled();
      expect(mockTenantLabelsUpsert).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for an unknown key or no tenant', async () => {
      await expect(service.updateLabels('tenant-1', 'nope', { labels: {} })).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.updateLabels(null, 'nope', { labels: {} })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('checks the labels before the rename, so a refused label leaves the name as it was', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      await expect(
        service.updateKey('tenant-1', 'bot-1', {
          rename: { name: 'bot-2', displayName: 'Bot 2' },
          agent_category: 'app',
          labels: { project: 'hack' },
        }),
      ).rejects.toThrow(BadRequestException);
      expect(updateQb.execute).not.toHaveBeenCalled();
      expect(manager.query).not.toHaveBeenCalled();
    });

    it('renames, changes the type and saves labels in one transaction', async () => {
      lockGetOne.mockResolvedValueOnce(agent).mockResolvedValueOnce(null);
      const saved = await service.updateKey('tenant-1', 'bot-1', {
        rename: { name: 'bot-2', displayName: 'Bot 2' },
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        labels: { team: 'data' },
        allowed_labels: { project: ['demo'] },
      });
      // Picking a tool adds tool: <platform> to the labels sent (C11, S7).
      expect(saved).toEqual({
        labels: { team: 'data', tool: 'openai-sdk' },
        allowed_labels: { project: ['demo'] },
        notice: null,
        derived: null,
      });
      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(updateQb.set).toHaveBeenCalledWith({ name: 'bot-2', display_name: 'Bot 2' });
      expect(updateQb.set).toHaveBeenCalledWith({ agent_name: 'bot-2' });
      expect(updateQb.set).toHaveBeenCalledWith({
        agent_category: 'app',
        agent_platform: 'openai-sdk',
        labels: { team: 'data', tool: 'openai-sdk' },
        allowed_labels: { project: ['demo'] },
      });
      expect(manager.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE notification_logs'),
        ['bot-2', 'tenant-1'],
      );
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
      [{ labels: null }, 'labels: Labels must be an object of name: value pairs.'],
      [
        { allowed_labels: null },
        'allowed_labels: Allowed labels must be an object that maps a name to a list of values.',
      ],
    ])('refuses %j with a 400 that names the field and writes nothing', async (fields, message) => {
      lockGetOne.mockResolvedValueOnce(agent);
      await expect(
        service.updateKey('tenant-1', 'bot-1', {
          rename: { name: 'bot-2', displayName: 'Bot 2' },
          ...(fields as object),
        }),
      ).rejects.toThrow(new BadRequestException(message));
      expect(updateQb.execute).not.toHaveBeenCalled();
      expect(manager.query).not.toHaveBeenCalled();
    });

    it('writes nothing when nothing changes', async () => {
      lockGetOne.mockResolvedValueOnce(agent);
      await expect(service.updateKey('tenant-1', 'bot-1', {})).resolves.toEqual({
        labels: agent.labels,
        allowed_labels: agent.allowed_labels,
        notice: null,
        derived: null,
      });
      expect(updateQb.execute).not.toHaveBeenCalled();
    });

    describe('the tool a tool label names (S9-D6)', () => {
      const plainKey = { ...agent, agent_platform: null, agent_category: null, allowed_labels: {} };

      it('moves the key to a known tool and its category', async () => {
        lockGetOne.mockResolvedValueOnce(plainKey);
        const saved = await service.updateKey('tenant-1', 'bot-1', {
          labels: { tool: 'claude-code' },
        });
        expect(saved.derived).toEqual({ agent_platform: 'claude-code', agent_category: 'coding' });
        expect(saved.labels).toEqual({ tool: 'claude-code' });
        expect(updateQb.set).toHaveBeenCalledWith({
          agent_platform: 'claude-code',
          agent_category: 'coding',
          labels: { tool: 'claude-code' },
        });
      });

      it('keeps a category the request sets', async () => {
        lockGetOne.mockResolvedValueOnce(plainKey);
        const saved = await service.updateKey('tenant-1', 'bot-1', {
          agent_category: 'personal',
          labels: { tool: 'other' },
        });
        expect(saved.derived).toEqual({ agent_platform: 'other', agent_category: 'personal' });
        expect(updateQb.set).toHaveBeenCalledWith({
          agent_category: 'personal',
          agent_platform: 'other',
          labels: { tool: 'other' },
        });
      });

      it('leaves the tool alone for an unknown value, which is only a label', async () => {
        lockGetOne.mockResolvedValueOnce(plainKey);
        const saved = await service.updateKey('tenant-1', 'bot-1', { labels: { tool: 'cursor' } });
        expect(saved.derived).toBeNull();
        expect(updateQb.set).toHaveBeenCalledWith({ labels: { tool: 'cursor' } });
      });

      it('leaves the tool alone when the label is removed or already matches', async () => {
        lockGetOne.mockResolvedValueOnce({ ...plainKey, agent_platform: 'codex' });
        const removed = await service.updateKey('tenant-1', 'bot-1', { labels: { team: 'a' } });
        expect(removed.derived).toBeNull();
        lockGetOne.mockResolvedValueOnce({ ...plainKey, agent_platform: 'codex' });
        const same = await service.updateKey('tenant-1', 'bot-1', { labels: { tool: 'codex' } });
        expect(same.derived).toBeNull();
      });

      it('lets an explicit agent_platform win over the tool label sent with it', async () => {
        lockGetOne.mockResolvedValueOnce(plainKey);
        const saved = await service.updateKey('tenant-1', 'bot-1', {
          agent_platform: 'hermes',
          labels: { tool: 'codex' },
        });
        expect(saved.derived).toBeNull();
        expect(saved.labels).toEqual({ tool: 'codex' });
        expect(updateQb.set).toHaveBeenCalledWith({
          agent_platform: 'hermes',
          labels: { tool: 'codex' },
        });
      });

      it('derives nothing when only the restriction map is sent', async () => {
        lockGetOne.mockResolvedValueOnce({ ...plainKey, labels: { tool: 'codex' } });
        const saved = await service.updateKey('tenant-1', 'bot-1', { allowed_labels: {} });
        expect(saved.derived).toBeNull();
      });
    });

    describe('the tool label (C11)', () => {
      const keyWithTool = {
        ...agent,
        agent_platform: 'openclaw',
        labels: { team: 'growth', tool: 'openclaw' },
        allowed_labels: {},
      };

      it('moves tool to the new platform when only the platform changes', async () => {
        lockGetOne.mockResolvedValueOnce(keyWithTool);
        const saved = await service.updateKey('tenant-1', 'bot-1', { agent_platform: 'hermes' });
        expect(saved.labels).toEqual({ team: 'growth', tool: 'hermes' });
        expect(updateQb.set).toHaveBeenCalledWith({
          agent_platform: 'hermes',
          labels: { team: 'growth', tool: 'hermes' },
        });
        expect(mockTenantLabelsUpsert).toHaveBeenCalledWith(
          'tenant-1',
          { team: 'growth', tool: 'hermes' },
          manager,
        );
      });

      it('adds tool to a key that has no label for its platform yet', async () => {
        lockGetOne.mockResolvedValueOnce({ ...agent, agent_platform: null, allowed_labels: null });
        const saved = await service.updateKey('tenant-1', 'bot-1', { agent_platform: 'codex' });
        expect(saved.labels).toEqual({ team: 'growth', tool: 'codex' });
      });

      it('keeps a tool value typed by hand when the same platform is sent again', async () => {
        lockGetOne.mockResolvedValueOnce({ ...keyWithTool, labels: { tool: 'my-claw' } });
        const saved = await service.updateKey('tenant-1', 'bot-1', { agent_platform: 'openclaw' });
        expect(saved.labels).toEqual({ tool: 'my-claw' });
        expect(updateQb.set).toHaveBeenCalledWith({ agent_platform: 'openclaw' });
        expect(mockTenantLabelsUpsert).not.toHaveBeenCalled();
      });

      it('keeps the tool named in labels sent with the platform', async () => {
        lockGetOne.mockResolvedValueOnce(keyWithTool);
        const saved = await service.updateKey('tenant-1', 'bot-1', {
          agent_platform: 'hermes',
          labels: { tool: 'custom' },
        });
        expect(saved.labels).toEqual({ tool: 'custom' });
      });

      describe('on a key that already holds 10 labels (LEAD-D22)', () => {
        const tenLabels = Object.fromEntries(
          Array.from({ length: 10 }, (_, i) => [`name${i}`, `value${i}`]),
        );
        const notice =
          'The key already holds 10 labels, so it does not get the label tool: hermes.';

        it('keeps the tool and skips the label when only the platform is sent', async () => {
          lockGetOne.mockResolvedValueOnce({
            ...agent,
            agent_platform: null,
            labels: tenLabels,
            allowed_labels: {},
          });
          const saved = await service.updateKey('tenant-1', 'bot-1', {
            agent_category: 'personal',
            agent_platform: 'hermes',
          });
          expect(saved).toEqual({ labels: tenLabels, allowed_labels: {}, notice, derived: null });
          expect(updateQb.set).toHaveBeenCalledWith({
            agent_category: 'personal',
            agent_platform: 'hermes',
          });
          expect(mockTenantLabelsUpsert).not.toHaveBeenCalled();
        });

        it('keeps the tool and skips the label when 10 labels are sent with it', async () => {
          lockGetOne.mockResolvedValueOnce({ ...agent, agent_platform: null, allowed_labels: {} });
          const saved = await service.updateKey('tenant-1', 'bot-1', {
            agent_platform: 'hermes',
            labels: tenLabels,
          });
          expect(saved.labels).toEqual(tenLabels);
          expect(saved.notice).toBe(notice);
          expect(updateQb.set).toHaveBeenCalledWith({
            agent_platform: 'hermes',
            labels: tenLabels,
          });
        });
      });

      it('refuses a tool the key restriction does not allow', async () => {
        lockGetOne.mockResolvedValueOnce({
          ...keyWithTool,
          allowed_labels: { tool: ['openclaw'] },
        });
        await expect(
          service.updateKey('tenant-1', 'bot-1', { agent_platform: 'hermes' }),
        ).rejects.toThrow(BadRequestException);
        expect(updateQb.execute).not.toHaveBeenCalled();
      });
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
        labels: {},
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
          labels: {},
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
          labels: {},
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
    it('soft-deletes the agent, disables its API keys, and invalidates caches', async () => {
      mockAgentGetOne.mockResolvedValueOnce({
        id: 'agent-id-1',
        name: 'my-agent',
        tenant_id: 'tenant-1',
      });

      const mockExecute = jest.fn().mockResolvedValue({});
      const mockManagerQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: mockExecute,
      };
      mockTransaction.mockImplementation(async (cb: (...args: unknown[]) => unknown) => {
        const manager = { createQueryBuilder: jest.fn().mockReturnValue(mockManagerQb) };
        return cb(manager);
      });

      await service.deleteAgent('test-user', 'my-agent');

      expect(mockTransaction).toHaveBeenCalledTimes(1);
      const updateCalls = mockManagerQb.update.mock.calls.map((c: unknown[]) => c[0]);
      expect(updateCalls).toEqual(['agents', 'agent_api_keys']);

      const agentSet = mockManagerQb.set.mock.calls[0][0] as Record<string, unknown>;
      expect(agentSet['is_active']).toBe(false);
      expect(typeof agentSet['deleted_at']).toBe('function');
      expect((agentSet['deleted_at'] as () => string)()).toBe('NOW()');

      const keySet = mockManagerQb.set.mock.calls[1][0];
      expect(keySet).toEqual({ is_active: false });

      expect(mockRoutingInvalidate).toHaveBeenCalledWith('agent-id-1');
      expect(mockOtlpClearCache).toHaveBeenCalledTimes(1);
    });

    it('throws NotFoundException and skips cache invalidation when agent missing', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);

      await expect(service.deleteAgent('test-user', 'nonexistent')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockTransaction).not.toHaveBeenCalled();
      expect(mockRoutingInvalidate).not.toHaveBeenCalled();
      expect(mockOtlpClearCache).not.toHaveBeenCalled();
    });
  });

  describe('updateAgentType', () => {
    it('should update agent_category and agent_platform', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-1', name: 'my-agent' });

      const mockExecute = jest.fn().mockResolvedValue({});
      const mockUpdateQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: mockExecute,
      };

      mockAgentCreateQueryBuilder
        .mockReturnValueOnce({
          select: jest.fn().mockReturnThis(),
          leftJoin: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: mockAgentGetOne,
          getMany: jest.fn().mockResolvedValue([]),
        })
        .mockReturnValueOnce(mockUpdateQb);

      await service.updateAgentType('test-user', 'my-agent', {
        agent_category: 'app',
        agent_platform: 'openai-sdk',
      });

      expect(mockUpdateQb.set).toHaveBeenCalledWith({
        agent_category: 'app',
        agent_platform: 'openai-sdk',
      });
      expect(mockUpdateQb.where).toHaveBeenCalledWith('id = :id', { id: 'agent-id-1' });
      expect(mockExecute).toHaveBeenCalledTimes(1);
    });

    it('should throw NotFoundException when agent not found', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);

      await expect(
        service.updateAgentType('test-user', 'nonexistent', { agent_category: 'personal' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should skip update when no fields provided', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-1', name: 'my-agent' });

      await service.updateAgentType('test-user', 'my-agent', {});

      // Only the findAgentByUser query builder should be created, not an update one
      expect(mockAgentCreateQueryBuilder).toHaveBeenCalledTimes(1);
    });

    it('should update only agent_category when only category provided', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-1', name: 'my-agent' });

      const mockExecute = jest.fn().mockResolvedValue({});
      const mockUpdateQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: mockExecute,
      };

      mockAgentCreateQueryBuilder
        .mockReturnValueOnce({
          select: jest.fn().mockReturnThis(),
          leftJoin: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: mockAgentGetOne,
          getMany: jest.fn().mockResolvedValue([]),
        })
        .mockReturnValueOnce(mockUpdateQb);

      await service.updateAgentType('test-user', 'my-agent', {
        agent_category: 'personal',
      });

      expect(mockUpdateQb.set).toHaveBeenCalledWith({ agent_category: 'personal' });
    });
  });

  describe('renameAgent', () => {
    it('should throw NotFoundException when agent not found', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);

      await expect(service.renameAgent('test-user', 'nonexistent', 'new-name')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ConflictException when new name already exists', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-1', name: 'old-agent' });
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-2', name: 'taken-name' });

      await expect(service.renameAgent('test-user', 'old-agent', 'taken-name')).rejects.toThrow(
        ConflictException,
      );
    });

    it('should rename agent and update all related tables in a transaction', async () => {
      mockAgentGetOne.mockResolvedValueOnce({
        id: 'agent-id-1',
        name: 'old-agent',
        tenant_id: 'tenant-1',
      });
      mockAgentGetOne.mockResolvedValueOnce(null);

      const mockExecute = jest.fn().mockResolvedValue({});
      const mockManagerQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: mockExecute,
      };
      const mockManagerQuery = jest.fn().mockResolvedValue([]);

      mockTransaction.mockImplementation(async (cb: (...args: unknown[]) => unknown) => {
        const manager = {
          createQueryBuilder: jest.fn().mockReturnValue(mockManagerQb),
          query: mockManagerQuery,
        };
        return cb(manager);
      });

      await service.renameAgent('test-user', 'old-agent', 'new-agent', 'New Agent');

      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(mockExecute).toHaveBeenCalledTimes(4);
      expect(mockManagerQb.update).toHaveBeenCalledWith('agents');
      expect(mockManagerQb.set).toHaveBeenCalledWith({
        name: 'new-agent',
        display_name: 'New Agent',
      });

      const updateCalls = mockManagerQb.update.mock.calls.map((c: unknown[]) => c[0]);
      expect(updateCalls).toContain('agents');
      expect(updateCalls).toContain('agent_messages');
      expect(updateCalls).toContain('requests');
      expect(updateCalls).toContain('notification_rules');
      expect(updateCalls).not.toContain('notification_logs');

      const tenantScopedWhereCalls = mockManagerQb.where.mock.calls.filter(
        (c: unknown[]) => typeof c[0] === 'string' && (c[0] as string).includes('tenant_id'),
      );
      expect(tenantScopedWhereCalls.length).toBe(3);
      for (const call of tenantScopedWhereCalls) {
        expect(call[1]).toEqual({ tenantId: 'tenant-1', currentName: 'old-agent' });
      }

      expect(mockManagerQuery).toHaveBeenCalledTimes(1);
      const [logsSql, logsParams] = mockManagerQuery.mock.calls[0];
      expect(logsSql).toContain('UPDATE notification_logs');
      expect(logsSql).toContain('notification_rules');
      expect(logsSql).toContain('tenant_id');
      expect(logsParams).toEqual(['new-agent', 'tenant-1']);
    });

    it('should short-circuit when slug is unchanged and only update display_name', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-1', name: 'my-agent' });

      const mockExecute = jest.fn().mockResolvedValue({});
      const mockAgentUpdateQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: mockExecute,
      };

      mockAgentCreateQueryBuilder
        .mockReturnValueOnce({
          select: jest.fn().mockReturnThis(),
          leftJoin: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          getOne: mockAgentGetOne,
          getMany: jest.fn().mockResolvedValue([]),
        })
        .mockReturnValueOnce(mockAgentUpdateQb);

      await service.renameAgent('test-user', 'my-agent', 'my-agent', 'My Agent');

      expect(mockTransaction).not.toHaveBeenCalled();
      expect(mockExecute).toHaveBeenCalledTimes(1);
      expect(mockAgentUpdateQb.set).toHaveBeenCalledWith({ display_name: 'My Agent' });
    });

    it('should short-circuit without update when slug unchanged and displayName is undefined', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'agent-id-1', name: 'my-agent' });

      await service.renameAgent('test-user', 'my-agent', 'my-agent');

      expect(mockTransaction).not.toHaveBeenCalled();
    });

    it('should rename without display_name when displayName is undefined', async () => {
      mockAgentGetOne.mockResolvedValueOnce({
        id: 'agent-id-1',
        name: 'old-agent',
        tenant_id: 'tenant-1',
      });
      mockAgentGetOne.mockResolvedValueOnce(null);

      const mockExecute = jest.fn().mockResolvedValue({});
      const mockManagerQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: mockExecute,
      };

      mockTransaction.mockImplementation(async (cb: (...args: unknown[]) => unknown) => {
        const manager = {
          createQueryBuilder: jest.fn().mockReturnValue(mockManagerQb),
          query: jest.fn().mockResolvedValue([]),
        };
        return cb(manager);
      });

      await service.renameAgent('test-user', 'old-agent', 'new-agent');

      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(mockManagerQb.set).toHaveBeenCalledWith({ name: 'new-agent' });
    });
  });

  describe('playground agent protection', () => {
    it('cannot delete a playground agent — findAgentByUser excludes is_playground=true rows', async () => {
      // Simulate the playground agent being invisible to the resolver (returns null).
      mockAgentGetOne.mockResolvedValueOnce(null);

      await expect(service.deleteAgent('test-user', 'playground')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockTransaction).not.toHaveBeenCalled();
    });

    it('cannot rename a playground agent — the resolver excludes is_playground=true rows', async () => {
      // The rename "find current agent" query also filters is_playground = false.
      mockAgentGetOne.mockResolvedValueOnce(null);

      await expect(service.renameAgent('test-user', 'playground', 'new-name')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockTransaction).not.toHaveBeenCalled();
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
