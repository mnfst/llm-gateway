import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AgentDuplicationService } from './agent-duplication.service';
import { Agent } from '../../entities/agent.entity';
import { RoutingCacheService } from '../../routing/routing-core/routing-cache.service';
import { TenantTagsService } from '../../tags/tenant-tags.service';
import { utcNow } from '../../common/utils/postgres-sql';
import { AutofixStatsService } from './autofix-stats.service';

process.env['BETTER_AUTH_SECRET'] = 'a'.repeat(64);

describe('AgentDuplicationService', () => {
  let service: AgentDuplicationService;
  let mockAgentGetOne: jest.Mock;
  let mockAgentGetRawMany: jest.Mock;
  let mockAgentQb: Record<string, jest.Mock>;
  let mockTransaction: jest.Mock;
  let mockInvalidateAgent: jest.Mock;
  let repoCounts: Record<string, number>;
  let repoRows: Record<string, unknown[]>;
  let countMock: jest.Mock;
  let insertedRows: Record<string, unknown[]>;
  let mockUpsertTags: jest.Mock;
  let mockRecordConsent: jest.Mock;

  const makeRepoMock = (entityName: string) => ({
    find: jest.fn(async () => repoRows[entityName] ?? []),
    count: jest.fn(async () => repoCounts[entityName] ?? 0),
    insert: jest.fn(async (rows: unknown[] | unknown) => {
      insertedRows[entityName] = insertedRows[entityName] ?? [];
      if (Array.isArray(rows)) insertedRows[entityName].push(...rows);
      else insertedRows[entityName].push(rows);
    }),
  });

  beforeEach(async () => {
    insertedRows = {};
    repoRows = {};
    repoCounts = {};
    mockAgentGetOne = jest.fn().mockResolvedValue(null);
    mockAgentGetRawMany = jest.fn().mockResolvedValue([]);
    countMock = jest.fn(async () => 0);

    mockAgentQb = {
      leftJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getOne: mockAgentGetOne,
      getRawMany: mockAgentGetRawMany,
    };

    mockInvalidateAgent = jest.fn();
    mockUpsertTags = jest.fn().mockResolvedValue(undefined);
    mockRecordConsent = jest.fn().mockResolvedValue(undefined);

    mockTransaction = jest.fn(async (cb: (manager: unknown) => unknown) => {
      const agentRepo = makeRepoMock('Agent');
      const apiKeyRepo = makeRepoMock('AgentApiKey');
      const tierRepo = makeRepoMock('TierAssignment');
      const specRepo = makeRepoMock('SpecificityAssignment');
      const headerTierRepo = makeRepoMock('HeaderTier');
      const modelParamsRepo = makeRepoMock('AgentModelParams');
      const agentProviderAccessRepo = makeRepoMock('AgentEnabledProvider');
      const workflowRepo = makeRepoMock('AgentWorkflow');
      const manager = {
        getRepository: (entity: { name: string }) => {
          switch (entity.name) {
            case 'Agent':
              return agentRepo;
            case 'AgentApiKey':
              return apiKeyRepo;
            case 'TierAssignment':
              return tierRepo;
            case 'SpecificityAssignment':
              return specRepo;
            case 'HeaderTier':
              return headerTierRepo;
            case 'AgentModelParams':
              return modelParamsRepo;
            case 'AgentEnabledProvider':
              return agentProviderAccessRepo;
            case 'AgentWorkflow':
              return workflowRepo;
            default:
              throw new Error(`Unexpected entity ${entity.name}`);
          }
        },
        query: jest.fn(async (sql: string, params: unknown[]) => {
          if (!sql.includes('INSERT INTO "agent_model_params"')) return;
          insertedRows['AgentModelParams'] = insertedRows['AgentModelParams'] ?? [];
          // Column order matches the tenant-scoped INSERT in the service: the
          // user_id column was dropped, so agent_id now rides in $2.
          insertedRows['AgentModelParams'].push({
            id: params[0],
            agent_id: params[1],
            scope_key: params[2],
            provider: params[3],
            auth_type: params[4],
            model_name: params[5],
            params: params[6],
            created_at: params[7],
            updated_at: params[8],
          });
        }),
      };
      return cb(manager);
    });

    const dataSourceMock = {
      transaction: mockTransaction,
      getRepository: (entity: { name: string }) => ({
        find: jest.fn(async () => repoRows[entity.name] ?? []),
        count: jest.fn(async (args: unknown) => {
          const res = countMock(entity.name, args);
          if (typeof res === 'number') return res;
          return repoCounts[entity.name] ?? 0;
        }),
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentDuplicationService,
        {
          provide: getRepositoryToken(Agent),
          useValue: { createQueryBuilder: jest.fn(() => mockAgentQb) },
        },
        { provide: DataSource, useValue: dataSourceMock },
        {
          provide: RoutingCacheService,
          useValue: { invalidateAgent: mockInvalidateAgent },
        },
        { provide: TenantTagsService, useValue: { upsert: mockUpsertTags } },
        { provide: AutofixStatsService, useValue: { recordAutofixConsent: mockRecordConsent } },
      ],
    }).compile();

    service = module.get<AgentDuplicationService>(AgentDuplicationService);
  });

  describe('getCopySummary', () => {
    it('returns enabled-provider count and counts of other copyable rows for the source agent', async () => {
      mockAgentGetOne.mockResolvedValueOnce({
        id: 'src-1',
        tenant_id: 't1',
        tags: { team: 'growth', project: 'web' },
      });
      repoCounts = {
        AgentEnabledProvider: 3,
        TierAssignment: 4,
        SpecificityAssignment: 2,
        AgentWorkflow: 1,
      };
      repoRows = {
        HeaderTier: [{ id: 'ht-1' }],
        AgentModelParams: [
          { id: 'mp1', scope_key: 'tier:default' },
          { id: 'mp2', scope_key: 'header:ht-1' },
          // Left behind by a deleted custom tier: not copied, so not counted.
          { id: 'mp3', scope_key: 'header:deleted' },
        ],
      };

      const result = await service.getCopySummary('tenant-1', 'source-agent');
      expect(result).toEqual({
        providers: 3,
        tierAssignments: 4,
        specificityAssignments: 2,
        headerTiers: 1,
        modelParams: 2,
        workflow: 1,
        tags: 2,
      });
    });

    it('counts no tag and no workflow for a key without them', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1', tags: null });
      const result = await service.getCopySummary('tenant-1', 'source-agent');
      expect(result.tags).toBe(0);
      expect(result.workflow).toBe(0);
    });

    it('throws NotFoundException when source agent is missing', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);
      await expect(service.getCopySummary('tenant-1', 'missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('summary exposes exactly the DuplicateAgentSummary key set (no customProviders drift)', async () => {
      // Pins the public contract the AgentsController forwards verbatim to the
      // dashboard. The Recent-Messages-style drift where a stray `customProviders`
      // field crept into the controller mock is impossible to reintroduce while
      // this exact-key assertion stands.
      mockAgentGetOne.mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1' });
      repoCounts = {
        AgentEnabledProvider: 1,
        TierAssignment: 0,
        SpecificityAssignment: 0,
      };

      const result = await service.getCopySummary('tenant-1', 'source-agent');
      expect(Object.keys(result).sort()).toEqual([
        'headerTiers',
        'modelParams',
        'providers',
        'specificityAssignments',
        'tags',
        'tierAssignments',
        'workflow',
      ]);
    });
  });

  describe('suggestName', () => {
    it('returns "<name>-copy" when unused', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'src-1' });
      mockAgentGetRawMany.mockResolvedValueOnce([{ name: 'source' }]);
      const result = await service.suggestName('tenant-1', 'source');
      expect(result).toBe('source-copy');
    });

    it('increments suffix when copy name is taken', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'src-1' });
      mockAgentGetRawMany.mockResolvedValueOnce([
        { name: 'source' },
        { name: 'source-copy' },
        { name: 'source-copy-2' },
      ]);
      const result = await service.suggestName('tenant-1', 'source');
      expect(result).toBe('source-copy-3');
    });

    it('throws NotFoundException when agent missing', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);
      await expect(service.suggestName('tenant-1', 'missing')).rejects.toThrow(NotFoundException);
    });

    it('falls back to a timestamp suffix when all preset suffixes collide', async () => {
      mockAgentGetOne.mockResolvedValueOnce({ id: 'src-1' });
      const names: { name: string }[] = [{ name: 'source-copy' }];
      for (let i = 2; i <= 999; i++) names.push({ name: `source-copy-${i}` });
      mockAgentGetRawMany.mockResolvedValueOnce(names);

      const result = await service.suggestName('tenant-1', 'source');
      expect(result).toMatch(/^source-copy-\d+$/);
      expect(result).not.toBe('source-copy-999');
    });
  });

  describe('duplicate', () => {
    it('throws NotFoundException when source does not exist', async () => {
      mockAgentGetOne.mockResolvedValueOnce(null);
      await expect(
        service.duplicate('tenant-1', 'missing', { name: 'copy', displayName: 'copy' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when new name already exists', async () => {
      mockAgentGetOne
        .mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1' })
        .mockResolvedValueOnce({ id: 'clash', tenant_id: 't1' });
      await expect(
        service.duplicate('tenant-1', 'src', { name: 'clash', displayName: 'clash' }),
      ).rejects.toThrow(ConflictException);
    });

    it('copies enabled-provider rows verbatim (no new credential rows) for both global and custom providers', async () => {
      // The main correctness test: both a global provider (anthropic) row and a
      // custom provider row must be copied pointing at the SAME tenant_providers rows.
      // No new TenantProvider rows, no new CustomProvider rows.
      mockAgentGetOne
        .mockResolvedValueOnce({
          id: 'src-1',
          tenant_id: 't1',
          name: 'source',
          description: 'a desc',
          agent_category: 'personal',
          agent_platform: 'openclaw',
          complexity_routing_enabled: true,
          tags: { team: 'growth' },
        })
        .mockResolvedValueOnce(null);

      repoRows = {
        AgentEnabledProvider: [
          { agent_id: 'src-1', tenant_provider_id: 'up-global' },
          { agent_id: 'src-1', tenant_provider_id: 'up-custom' },
        ],
        TierAssignment: [
          {
            id: 't1',
            agent_id: 'src-1',
            tier: 'standard',
            override_route: null,
            auto_assigned_route: null,
            fallback_routes: ['x'],
          },
        ],
        SpecificityAssignment: [
          {
            id: 's1',
            agent_id: 'src-1',
            category: 'coding',
            is_active: true,
            override_route: null,
            auto_assigned_route: 'auto',
            fallback_routes: null,
          },
        ],
        AgentModelParams: [
          {
            id: 'mp1',
            agent_id: 'src-1',
            provider: 'deepseek',
            auth_type: 'api_key',
            model_name: 'deepseek-v4',
            scope_key: 'tier:default',
            params: { thinking: { type: 'disabled' } },
          },
          // custom-provider-keyed row — provider is copied verbatim (user-global, shared)
          {
            id: 'mp2',
            agent_id: 'src-1',
            provider: 'custom:cp1',
            auth_type: 'api_key',
            model_name: 'qwen-72b',
            scope_key: 'tier:default',
            params: { thinking: { type: 'enabled' } },
          },
        ],
      };

      const result = await service.duplicate('tenant-1', 'source', {
        name: 'source-copy',
        displayName: 'source-copy',
      });

      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(result.agentName).toBe('source-copy');
      expect(result.apiKey).toMatch(/^mnfst_/);
      // 2 enabled-provider rows copied: one for the global provider, one for the custom provider
      expect(result.copied).toEqual({
        providers: 2,
        tierAssignments: 1,
        specificityAssignments: 1,
        headerTiers: 0,
        modelParams: 2,
        workflow: 0,
        tags: 1,
      });

      expect(insertedRows['Agent']).toHaveLength(1);
      const [agentRow] = insertedRows['Agent'] as Array<Record<string, unknown>>;
      expect(agentRow['name']).toBe('source-copy');
      expect(agentRow['tenant_id']).toBe('t1');
      expect(agentRow['agent_category']).toBe('personal');
      expect(agentRow['complexity_routing_enabled']).toBe(true);
      expect(agentRow['tags']).toEqual({ team: 'growth' });
      // The copy's pairs are remembered like a new key's, in the same transaction.
      expect(mockUpsertTags).toHaveBeenCalledWith('t1', { team: 'growth' }, expect.anything());

      expect(insertedRows['AgentApiKey']).toHaveLength(1);
      const [apiKeyRow] = insertedRows['AgentApiKey'] as Array<Record<string, unknown>>;
      expect(apiKeyRow['agent_id']).toBe(agentRow['id']);
      expect(apiKeyRow['label']).toContain('source-copy');

      // Two enabled-provider rows inserted verbatim — pointing at the original tenant_provider_id values
      const enabledRows = insertedRows['AgentEnabledProvider'] as Array<Record<string, unknown>>;
      expect(enabledRows).toHaveLength(2);
      const globalRow = enabledRows.find((g) => g['tenant_provider_id'] === 'up-global');
      expect(globalRow).toBeDefined();
      expect(globalRow!['agent_id']).toBe(agentRow['id']);
      const customRow = enabledRows.find((g) => g['tenant_provider_id'] === 'up-custom');
      expect(customRow).toBeDefined();
      expect(customRow!['agent_id']).toBe(agentRow['id']);

      // Per-route model params: both rows copied verbatim (custom:cp1 NOT remapped)
      const mpRows = insertedRows['AgentModelParams'] as Array<Record<string, unknown>>;
      expect(mpRows).toHaveLength(2);
      const deepseekRow = mpRows.find((r) => r['provider'] === 'deepseek')!;
      expect(deepseekRow['agent_id']).toBe(agentRow['id']);
      expect(deepseekRow['model_name']).toBe('deepseek-v4');
      expect(deepseekRow['params']).toEqual({ thinking: { type: 'disabled' } });
      const customMpRow = mpRows.find((r) => r['provider'] === 'custom:cp1')!;
      expect(customMpRow['provider']).toBe('custom:cp1');
      expect(customMpRow['agent_id']).toBe(agentRow['id']);

      expect(mockInvalidateAgent).toHaveBeenCalledWith(agentRow['id']);
    });

    it('copies custom tiers under new ids, with their model params', async () => {
      mockAgentGetOne
        .mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1', name: 'source' })
        .mockResolvedValueOnce(null);
      const tier = {
        tenant_id: 't1',
        name: 'Premium',
        header_key: 'x-tier',
        header_value: 'premium',
        badge_color: 'indigo',
        sort_order: 1,
        enabled: false,
        override_route: { provider: 'openai', authType: 'api_key', model: 'gpt-4o' },
        fallback_routes: [{ provider: 'openai', authType: 'api_key', model: 'gpt-4o-mini' }],
        output_modality: 'text',
        response_mode: 'stream',
      };
      const params = { provider: 'openai', auth_type: 'api_key', model_name: 'gpt-4o', params: {} };
      repoRows = {
        HeaderTier: [{ ...tier, id: 'ht-1', agent_id: 'src-1' }],
        AgentModelParams: [
          { ...params, id: 'mp1', scope_key: 'header:ht-1' },
          { ...params, id: 'mp2', scope_key: 'header:deleted' },
        ],
      };

      const result = await service.duplicate('tenant-1', 'source', {
        name: 'copy',
        displayName: 'copy',
      });

      const [copy] = insertedRows['HeaderTier'] as Array<Record<string, unknown>>;
      expect(copy).toMatchObject({ ...tier, agent_id: result.agentId });
      expect(copy['id']).not.toBe('ht-1');
      const paramRows = insertedRows['AgentModelParams'] as Array<Record<string, unknown>>;
      expect(paramRows.map((r) => r['scope_key'])).toEqual([`header:${copy['id']}`]);
      expect(result.copied).toMatchObject({ headerTiers: 1, modelParams: 1 });
    });

    it.each([
      [true, true, 1],
      [false, false, 0],
      // No explicit choice: the copy inherits the deployment default too.
      [null, true, 0],
    ])(
      'keeps Autofix %s and recording %s, recording consent %i time(s)',
      async (autofix, recording, consents) => {
        mockAgentGetOne
          .mockResolvedValueOnce({
            id: 'src-1',
            tenant_id: 't1',
            name: 'source',
            autofix_enabled: autofix,
            record_messages: recording,
          })
          .mockResolvedValueOnce(null);

        await service.duplicate('tenant-1', 'source', { name: 'copy', displayName: 'copy' });

        const [agentRow] = insertedRows['Agent'] as Array<Record<string, unknown>>;
        expect(agentRow['autofix_enabled']).toBe(autofix);
        expect(agentRow['record_messages']).toBe(recording);
        expect(mockRecordConsent).toHaveBeenCalledTimes(consents);
      },
    );

    it('skips insert batches when source has no enabled providers or rows', async () => {
      // Covers the `sourceEnabledRows.length === 0` branch and empty-row branches.
      mockAgentGetOne
        .mockResolvedValueOnce({
          id: 'src-1',
          tenant_id: 't1',
          name: 'source',
          description: null,
          agent_category: null,
          agent_platform: null,
        })
        .mockResolvedValueOnce(null);

      // All repoRows default to [] via makeRepoMock — no explicit setup needed
      const result = await service.duplicate('tenant-1', 'source', {
        name: 'source-copy',
        displayName: 'source-copy',
      });

      expect(result.copied).toEqual({
        providers: 0,
        tierAssignments: 0,
        specificityAssignments: 0,
        headerTiers: 0,
        modelParams: 0,
        workflow: 0,
        tags: 0,
      });
      expect(insertedRows['AgentWorkflow']).toBeUndefined();
      expect(insertedRows['TierAssignment']).toBeUndefined();
      expect(insertedRows['SpecificityAssignment']).toBeUndefined();
      expect(insertedRows['AgentModelParams']).toBeUndefined();
      expect(insertedRows['AgentEnabledProvider']).toBeUndefined();
    });

    it('gives the copy the workflow of the source, in the same transaction', async () => {
      mockAgentGetOne
        .mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1', name: 'source' })
        .mockResolvedValueOnce(null);
      const definition = {
        version: 1,
        start: 'start',
        nodes: [{ id: 'guard', guardrail: 'g1' }],
      };
      repoRows = {
        AgentWorkflow: [
          {
            agent_id: 'src-1',
            tenant_id: 't1',
            definition,
            created_at: '2026-01-01 00:00:00.000',
            updated_at: '2026-01-02 00:00:00.000',
          },
        ],
      };

      const result = await service.duplicate('tenant-1', 'source', {
        name: 'source-copy',
        displayName: 'source-copy',
      });

      expect(result.copied.workflow).toBe(1);
      expect(mockTransaction).toHaveBeenCalledTimes(1);
      // The steps keep the ids of the connections they name: those belong to the tenant.
      expect(insertedRows['AgentWorkflow']).toEqual([
        {
          agent_id: result.agentId,
          tenant_id: 't1',
          definition,
          created_at: utcNow,
          updated_at: utcNow,
        },
      ]);
      // The proxy of every replica reads the workflow of the new key from the database.
      expect(mockInvalidateAgent).toHaveBeenCalledWith(result.agentId);
    });

    // A custom tier belongs to its key and is copied under a new id. A model step that kept
    // the id of the source's tier would name a route the copy does not have.
    it('points the model steps of the copied workflow at the copies of the custom tiers', async () => {
      mockAgentGetOne
        .mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1', name: 'source' })
        .mockResolvedValueOnce(null);
      const step = (id: string, source: string, tier: string | null) => ({
        id,
        type: 'inference',
        source,
        tier,
        outputs: { next: null },
      });
      repoRows = {
        HeaderTier: [{ id: 'ht-1', agent_id: 'src-1', tenant_id: 't1', name: 'Premium' }],
        AgentWorkflow: [
          {
            agent_id: 'src-1',
            tenant_id: 't1',
            definition: {
              version: 1,
              start: 'start',
              nodes: [
                { id: 'start', type: 'start', outputs: { next: 'premium' } },
                step('premium', 'tier', 'ht-1'),
                step('gone', 'tier', 'deleted-tier'),
                step('unset', 'tier', null),
                step('default', 'routing', null),
              ],
            },
          },
        ],
      };

      await service.duplicate('tenant-1', 'source', { name: 'copy', displayName: 'copy' });

      const [tier] = insertedRows['HeaderTier'] as Array<Record<string, unknown>>;
      const [workflow] = insertedRows['AgentWorkflow'] as Array<{
        definition: { nodes: Array<{ id: string; tier?: string | null }> };
      }>;
      const tiers = Object.fromEntries(workflow.definition.nodes.map((n) => [n.id, n.tier]));
      expect(tier['id']).not.toBe('ht-1');
      expect(tiers).toEqual({
        start: undefined,
        premium: tier['id'],
        // A tier deleted from under the workflow has no copy: the step keeps its id.
        gone: 'deleted-tier',
        unset: null,
        default: null,
      });
    });

    it('copies as it is a workflow whose stored steps can no longer be read', async () => {
      mockAgentGetOne
        .mockResolvedValueOnce({ id: 'src-1', tenant_id: 't1', name: 'source' })
        .mockResolvedValueOnce(null);
      const definition = { version: 99 };
      repoRows = { AgentWorkflow: [{ agent_id: 'src-1', tenant_id: 't1', definition }] };

      await service.duplicate('tenant-1', 'source', { name: 'copy', displayName: 'copy' });

      expect(insertedRows['AgentWorkflow']).toEqual([
        expect.objectContaining({ definition: { version: 99 } }),
      ]);
    });

    it('passes is_playground = false filter in every findOwnedAgent query builder call', async () => {
      // Ensures the new andWhere('a.is_playground = false') clause is present so the
      // playground agent is always excluded from source resolution.
      mockAgentGetOne.mockResolvedValueOnce(null);

      await expect(
        service.duplicate('tenant-1', 'Playground', { name: 'copy', displayName: 'copy' }),
      ).rejects.toThrow(NotFoundException);

      const andWhereCalls = (mockAgentQb.andWhere as jest.Mock).mock.calls as string[][];
      const hasPlaygroundFilter = andWhereCalls.some(([expr]) =>
        /is_playground.*false/i.test(expr),
      );
      expect(hasPlaygroundFilter).toBe(true);
    });
  });
});
