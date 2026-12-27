import { Test, TestingModule } from '@nestjs/testing';
import { CacheModule } from '@nestjs/cache-manager';
import { NotFoundException } from '@nestjs/common';
import { AgentsController } from './agents.controller';
import { TimeseriesQueriesService } from '../services/timeseries-queries.service';
import { AgentLifecycleService } from '../services/agent-lifecycle.service';
import { AgentDuplicationService } from '../services/agent-duplication.service';
import { ApiKeyGeneratorService } from '../../otlp/services/api-key.service';
import { TenantCacheService } from '../../common/services/tenant-cache.service';
import { AgentListCacheService } from '../../common/services/agent-list-cache.service';
import { IngestEventBusService } from '../../common/services/ingest-event-bus.service';
import { ProviderService } from '../../routing/routing-core/provider.service';
import { AutofixStatsService } from '../services/autofix-stats.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { RouteTestRefusal, RouteTestService } from '../../routing/route-test/route-test.service';

describe('AgentsController: default key and test request (S7)', () => {
  let controller: AgentsController;
  let ensureDefaultKey: jest.Mock;
  let findAgentInfo: jest.Mock;
  let ensureForUser: jest.Mock;
  let run: jest.Mock;
  let emit: jest.Mock;
  let invalidate: jest.Mock;
  let cacheDel: jest.SpyInstance;

  beforeEach(async () => {
    ensureDefaultKey = jest.fn();
    findAgentInfo = jest.fn();
    ensureForUser = jest.fn().mockResolvedValue('tenant-new');
    run = jest.fn();
    emit = jest.fn();
    invalidate = jest.fn().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      imports: [CacheModule.register()],
      controllers: [AgentsController],
      providers: [
        { provide: TimeseriesQueriesService, useValue: {} },
        { provide: AgentLifecycleService, useValue: { ensureDefaultKey, findAgentInfo } },
        { provide: AgentDuplicationService, useValue: {} },
        { provide: ApiKeyGeneratorService, useValue: {} },
        { provide: IngestEventBusService, useValue: { emit } },
        { provide: ProviderService, useValue: {} },
        { provide: AutofixStatsService, useValue: {} },
        { provide: AgentListCacheService, useValue: { invalidate } },
        { provide: TenantCacheService, useValue: { ensureForUser } },
        { provide: RouteTestService, useValue: { run } },
      ],
    }).compile();
    controller = module.get(AgentsController);
    cacheDel = jest.spyOn(module.get(CACHE_MANAGER), 'del');
  });

  describe('POST /agents/ensure-default', () => {
    const created = {
      agent: {
        id: 'a1',
        name: 'default',
        display_name: 'default',
        agent_category: null,
        agent_platform: null,
        tags: {},
      },
      apiKey: 'mnfst_secret',
    };

    it('creates the tenant when the account has none, then answers the new key', async () => {
      ensureDefaultKey.mockResolvedValueOnce(created);
      const result = await controller.ensureDefaultKey({ tenantId: null, userId: 'u1' });
      expect(ensureForUser).toHaveBeenCalledWith('u1');
      expect(ensureDefaultKey).toHaveBeenCalledWith('tenant-new', 'u1');
      expect(result).toEqual(created);
      expect(invalidate).toHaveBeenCalledWith('tenant-new');
      // The new key counts in the Autofix status, so its cached answer goes too.
      expect(cacheDel).toHaveBeenCalledWith('tenant-new:/api/v1/autofix/status');
      expect(emit).toHaveBeenCalledWith('tenant-new', 'agent', 'u1');
    });

    it('answers { agent: null } when the account already has a key', async () => {
      ensureDefaultKey.mockResolvedValueOnce(null);
      const result = await controller.ensureDefaultKey({ tenantId: 't1', userId: 'u1' });
      expect(ensureForUser).not.toHaveBeenCalled();
      expect(result).toEqual({ agent: null });
      expect(invalidate).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
    });

    it('answers 404 with neither a tenant nor a user', async () => {
      await expect(controller.ensureDefaultKey({ tenantId: null, userId: null })).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('POST /agents/:agentName/test-request', () => {
    const info = { agent_name: 'default', agent_platform: null };

    it('answers the route test result', async () => {
      findAgentInfo.mockResolvedValueOnce(info);
      run.mockResolvedValueOnce({ agent: 'default', ok: true, reply: 'OK' });
      const result = await controller.testRequest({ tenantId: 't1', userId: 'u1' }, 'default');
      expect(run).toHaveBeenCalledWith('t1', info, {});
      expect(result).toEqual({ agent: 'default', ok: true, reply: 'OK' });
    });

    it('answers a refused request as ok: false with its text', async () => {
      findAgentInfo.mockResolvedValueOnce(info);
      run.mockRejectedValueOnce(
        new RouteTestRefusal('[🦚 Manifest M101] No provider is connected yet.'),
      );
      const result = await controller.testRequest({ tenantId: 't1', userId: 'u1' }, 'default');
      expect(result).toEqual({
        agent: 'default',
        ok: false,
        error: '[🦚 Manifest M101] No provider is connected yet.',
      });
    });

    it('lets a server fault through as an error, not an answer', async () => {
      findAgentInfo.mockResolvedValueOnce(info);
      run.mockRejectedValueOnce(new Error('connection terminated'));
      await expect(
        controller.testRequest({ tenantId: 't1', userId: 'u1' }, 'default'),
      ).rejects.toThrow('connection terminated');
    });

    it('answers 404 for an unknown key or no tenant', async () => {
      findAgentInfo.mockResolvedValueOnce(null);
      await expect(
        controller.testRequest({ tenantId: 't1', userId: 'u1' }, 'nope'),
      ).rejects.toThrow(NotFoundException);
      findAgentInfo.mockResolvedValueOnce(info);
      await expect(
        controller.testRequest({ tenantId: null, userId: 'u1' }, 'default'),
      ).rejects.toThrow(NotFoundException);
      expect(run).not.toHaveBeenCalled();
    });
  });
});
