import { NotFoundException } from '@nestjs/common';
import { CustomProviderController } from './custom-provider/custom-provider.controller';
import { CustomProviderService } from './custom-provider/custom-provider.service';
import { ProviderService } from './routing-core/provider.service';
import { CustomModelSyncService } from './custom-provider/custom-model-sync.service';
import { ResolveAgentService } from './routing-core/resolve-agent.service';
import { Agent } from '../entities/agent.entity';

const mockCtx = { tenantId: 'tenant-1', userId: 'user-1' } as never;

describe('CustomProviderController', () => {
  let controller: CustomProviderController;
  let mockCustomProviderService: Record<string, jest.Mock>;
  let mockProviderService: Record<string, jest.Mock>;
  let mockResolveAgent: Record<string, jest.Mock>;
  let noteListed: jest.Mock;

  beforeEach(() => {
    mockCustomProviderService = {
      list: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({
        id: 'cp-1',
        name: 'Groq',
        base_url: 'https://api.groq.com/v1',
        models: [{ model_name: 'llama-3.1-70b' }],
        created_at: '2026-03-04T00:00:00Z',
      }),
      update: jest.fn().mockResolvedValue({
        id: 'cp-1',
        name: 'Updated Groq',
        base_url: 'https://api.groq.com/v2',
        models: [{ model_name: 'llama-3.1-70b' }],
        created_at: '2026-03-04T00:00:00Z',
      }),
      remove: jest.fn().mockResolvedValue(undefined),
      probeModels: jest.fn().mockResolvedValue([{ model_name: 'm1' }, { model_name: 'm2' }]),
      loadStoredApiKey: jest.fn().mockResolvedValue(undefined),
    };
    mockProviderService = {
      getProviders: jest.fn().mockResolvedValue([]),
    };
    mockResolveAgent = {
      resolve: jest
        .fn()
        .mockResolvedValue({ id: 'agent-001', name: 'test-agent', tenant_id: 'tenant-1' } as Agent),
    };

    noteListed = jest.fn();
    controller = new CustomProviderController(
      mockCustomProviderService as unknown as CustomProviderService,
      mockProviderService as unknown as ProviderService,
      mockResolveAgent as unknown as ResolveAgentService,
      { noteListed } as unknown as CustomModelSyncService,
    );
  });

  describe('workspace routes', () => {
    const noTenant = { tenantId: null, userId: 'user-1' };

    afterEach(() => {
      expect(mockResolveAgent.resolve).not.toHaveBeenCalled();
    });

    it('lists custom providers by the authenticated tenant', async () => {
      mockCustomProviderService.list.mockResolvedValue([{ id: 'cp-1', name: 'Groq' }]);

      await expect(controller.listForWorkspace(mockCtx)).resolves.toEqual([
        expect.objectContaining({ id: 'cp-1', name: 'Groq', has_api_key: false }),
      ]);
      expect(mockCustomProviderService.list).toHaveBeenCalledWith('tenant-1');
    });

    it('returns an empty list before the tenant exists', () => {
      expect(controller.listForWorkspace(noTenant)).toEqual([]);
      expect(mockCustomProviderService.list).not.toHaveBeenCalled();
    });

    it('probes with the stored key for the same tenant', async () => {
      const body = {
        provider_id: 'cp-1',
        base_url: 'https://api.groq.com/v1',
        api_kind: 'openai' as const,
      };
      mockCustomProviderService.loadStoredApiKey.mockResolvedValue('stored-key');

      await expect(controller.probeForWorkspace(mockCtx, body)).resolves.toEqual({
        models: [{ model_name: 'm1' }, { model_name: 'm2' }],
      });
      expect(mockCustomProviderService.loadStoredApiKey).toHaveBeenCalledWith(
        'tenant-1',
        'cp-1',
        body.base_url,
        'openai',
      );
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        body.base_url,
        'stored-key',
        'openai',
        undefined,
      );
    });

    it('updates and removes a provider within the authenticated tenant', async () => {
      const body = { base_url: 'https://api.groq.com/v2' };
      await expect(controller.updateForWorkspace(mockCtx, 'cp-1', body)).resolves.toMatchObject({
        id: 'cp-1',
        base_url: body.base_url,
      });
      expect(mockCustomProviderService.update).toHaveBeenCalledWith(
        'cp-1',
        'tenant-1',
        body,
        'user-1',
      );

      await expect(controller.removeForWorkspace(mockCtx, 'cp-1')).resolves.toEqual({ ok: true });
      expect(mockCustomProviderService.remove).toHaveBeenCalledWith('tenant-1', 'cp-1', 'user-1');
    });

    it('rejects writes and probes when there is no owning tenant', () => {
      const body = { base_url: 'https://api.groq.com/v2' };
      expect(() => controller.probeForWorkspace(noTenant, body)).toThrow(NotFoundException);
      expect(() => controller.updateForWorkspace(noTenant, 'cp-1', body)).toThrow(
        NotFoundException,
      );
      expect(() => controller.removeForWorkspace(noTenant, 'cp-1')).toThrow(NotFoundException);

      expect(mockCustomProviderService.probeModels).not.toHaveBeenCalled();
      expect(mockCustomProviderService.update).not.toHaveBeenCalled();
      expect(mockCustomProviderService.remove).not.toHaveBeenCalled();
    });
  });

  /* ── resolveAgent ── */

  describe('resolveAgent', () => {
    it('throws NotFoundException when tenant is not found', async () => {
      mockResolveAgent.resolve.mockRejectedValue(new NotFoundException('Tenant not found'));
      await expect(controller.list(mockCtx, { agentName: 'test-agent' } as never)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  /* ── list ── */

  describe('list', () => {
    it('returns mapped custom providers with has_api_key', async () => {
      mockCustomProviderService.list.mockResolvedValue([
        {
          id: 'cp-1',
          name: 'Groq',
          alias: 'groq',
          base_url: 'https://api.groq.com/v1',
          models: [{ model_name: 'llama' }],
          created_at: '2026-03-04',
        },
      ]);
      mockProviderService.getProviders.mockResolvedValue([
        { provider: 'custom:cp-1', api_key_encrypted: 'enc-value' },
      ]);

      const result = await controller.list(mockCtx, { agentName: 'test-agent' } as never);

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        id: 'cp-1',
        name: 'Groq',
        alias: 'groq',
        base_url: 'https://api.groq.com/v1',
        has_api_key: true,
        models: [{ model_name: 'llama' }],
        created_at: '2026-03-04',
      });
    });

    it('returns has_api_key false when no matching user provider', async () => {
      mockCustomProviderService.list.mockResolvedValue([
        {
          id: 'cp-1',
          name: 'Local',
          base_url: 'http://localhost:8000',
          models: [],
          created_at: '2026-03-04',
        },
      ]);
      mockProviderService.getProviders.mockResolvedValue([]);

      const result = await controller.list(mockCtx, { agentName: 'test-agent' } as never);

      expect(result[0].has_api_key).toBe(false);
    });

    it('returns has_api_key false when user provider has no key', async () => {
      mockCustomProviderService.list.mockResolvedValue([
        {
          id: 'cp-1',
          name: 'Local',
          base_url: 'http://localhost:8000',
          models: [],
          created_at: '2026-03-04',
        },
      ]);
      mockProviderService.getProviders.mockResolvedValue([
        { provider: 'custom:cp-1', api_key_encrypted: null },
      ]);

      const result = await controller.list(mockCtx, { agentName: 'test-agent' } as never);

      expect(result[0].has_api_key).toBe(false);
    });

    it('returns empty array when no custom providers and skips tenant_providers query', async () => {
      const result = await controller.list(mockCtx, { agentName: 'test-agent' } as never);
      expect(result).toEqual([]);
      expect(mockProviderService.getProviders).toHaveBeenCalled();
    });
  });

  /* ── create ── */

  it('notes what the server lists after each save', async () => {
    const body = { name: 'Groq', base_url: 'https://api.groq.com/v1', models: [] };
    await controller.create(mockCtx, { agentName: 'test-agent' }, body);
    await controller.updateForWorkspace(mockCtx, 'cp-1', { name: 'Updated Groq' });
    expect(noteListed.mock.calls.map(([cp]) => cp.name)).toEqual(['Groq', 'Updated Groq']);
  });

  describe('create', () => {
    it('creates custom provider and returns mapped response', async () => {
      mockProviderService.getProviders.mockResolvedValue([
        { provider: 'custom:cp-1', api_key_encrypted: 'encrypted' },
      ]);

      const body = {
        name: 'Groq',
        base_url: 'https://api.groq.com/v1',
        apiKey: 'gsk_test',
        models: [{ model_name: 'llama-3.1-70b' }],
      };

      const result = await controller.create(
        mockCtx,
        { agentName: 'test-agent' } as never,
        body as never,
      );

      expect(mockCustomProviderService.create).toHaveBeenCalledWith('tenant-1', body, 'user-1');
      expect(result.id).toBe('cp-1');
      expect(result.name).toBe('Groq');
      expect(result.has_api_key).toBe(true);
    });

    it('returns has_api_key false when no user provider found', async () => {
      mockProviderService.getProviders.mockResolvedValue([]);

      const body = {
        name: 'Local',
        base_url: 'http://localhost:8000',
        models: [{ model_name: 'model' }],
      };

      const result = await controller.create(
        mockCtx,
        { agentName: 'test-agent' } as never,
        body as never,
      );

      expect(result.has_api_key).toBe(false);
    });

    it('passes { allowPlayground: true } so the Playground agent can create custom providers', async () => {
      mockProviderService.getProviders.mockResolvedValue([]);

      const body = {
        name: 'Local LLM',
        base_url: 'http://localhost:11434/v1',
        models: [{ model_name: 'llama3' }],
      };

      await controller.create(mockCtx, { agentName: 'Playground' } as never, body as never);

      expect(mockResolveAgent.resolve).toHaveBeenCalledWith('tenant-1', 'Playground', {
        allowPlayground: true,
      });
    });
  });

  /* ── update ── */

  describe('update', () => {
    it('updates custom provider and returns mapped response', async () => {
      mockProviderService.getProviders.mockResolvedValue([
        { provider: 'custom:cp-1', api_key_encrypted: 'encrypted' },
      ]);

      const body = { name: 'Updated Groq' };

      const result = await controller.update(mockCtx, 'test-agent', 'cp-1', body as never);

      expect(mockCustomProviderService.update).toHaveBeenCalledWith(
        'cp-1',
        'tenant-1',
        body,
        'user-1',
      );
      expect(result.id).toBe('cp-1');
      expect(result.name).toBe('Updated Groq');
      expect(result.has_api_key).toBe(true);
    });

    it('returns has_api_key false when no user provider found', async () => {
      mockProviderService.getProviders.mockResolvedValue([]);

      const result = await controller.update(mockCtx, 'test-agent', 'cp-1', {
        name: 'Updated',
      } as never);

      expect(result.has_api_key).toBe(false);
    });

    it('propagates NotFoundException through resolveAgent', async () => {
      mockResolveAgent.resolve.mockRejectedValue(new NotFoundException('Tenant not found'));

      await expect(
        controller.update(mockCtx, 'test-agent', 'cp-1', { name: 'X' } as never),
      ).rejects.toThrow(NotFoundException);
    });
  });

  /* ── remove ── */

  describe('remove', () => {
    it('removes custom provider and returns ok', async () => {
      const result = await controller.remove(mockCtx, 'test-agent', 'cp-1');

      expect(mockCustomProviderService.remove).toHaveBeenCalledWith('tenant-1', 'cp-1', 'user-1');
      expect(result).toEqual({ ok: true });
    });

    it('propagates NotFoundException through resolveAgent', async () => {
      mockResolveAgent.resolve.mockRejectedValue(new NotFoundException('Tenant not found'));

      await expect(controller.remove(mockCtx, 'test-agent', 'cp-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  /* ── probe ── */

  describe('probe', () => {
    it('resolves the agent (authz) and returns the probed models', async () => {
      const result = await controller.probe(mockCtx, 'test-agent', {
        base_url: 'http://host.docker.internal:8000/v1',
        apiKey: 'sk-x',
      } as never);

      expect(mockResolveAgent.resolve).toHaveBeenCalledWith('tenant-1', 'test-agent', {
        allowPlayground: true,
      });
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'http://host.docker.internal:8000/v1',
        'sk-x',
        undefined,
        undefined,
      );
      expect(result).toEqual({ models: [{ model_name: 'm1' }, { model_name: 'm2' }] });
    });

    it('prefers a typed key over the stored one even when provider_id is sent', async () => {
      await controller.probe(mockCtx, 'test-agent', {
        base_url: 'http://host.docker.internal:8000/v1',
        apiKey: 'sk-typed',
        provider_id: 'cp-1',
      } as never);

      expect(mockCustomProviderService.loadStoredApiKey).not.toHaveBeenCalled();
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'http://host.docker.internal:8000/v1',
        'sk-typed',
        undefined,
        undefined,
      );
    });

    it('forwards api_kind to the service when provided in the body', async () => {
      await controller.probe(mockCtx, 'test-agent', {
        base_url: 'https://api.anthropic.com',
        apiKey: 'sk-ant-x',
        api_kind: 'anthropic',
      } as never);
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'https://api.anthropic.com',
        'sk-ant-x',
        'anthropic',
        undefined,
      );
    });

    it('forwards provider_name so probe results can be price-enriched', async () => {
      await controller.probe(mockCtx, 'test-agent', {
        base_url: 'https://api.kilo.ai/api/gateway',
        apiKey: 'kilo-x',
        provider_name: 'Kilo Gateway',
      } as never);
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'https://api.kilo.ai/api/gateway',
        'kilo-x',
        undefined,
        'Kilo Gateway',
      );
    });

    it('decrypts the stored key under the resolved tenant when provider_id is sent without apiKey', async () => {
      // Edit-mode: the form has no plaintext key, so it forwards provider_id
      // and the controller looks up the stored key scoped to the resolved
      // tenant_id. The submitted base_url + api_kind go along so the service
      // can refuse to release the key for any other endpoint.
      mockCustomProviderService.loadStoredApiKey.mockResolvedValue('sk-stored');
      await controller.probe(mockCtx, 'test-agent', {
        base_url: 'http://host.docker.internal:8000/v1',
        api_kind: 'anthropic',
        provider_id: 'cp-edit-id',
      } as never);
      expect(mockCustomProviderService.loadStoredApiKey).toHaveBeenCalledWith(
        'tenant-1',
        'cp-edit-id',
        'http://host.docker.internal:8000/v1',
        'anthropic',
      );
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'http://host.docker.internal:8000/v1',
        'sk-stored',
        'anthropic',
        undefined,
      );
    });

    it('still probes (unauth) when provider_id is sent but no stored key exists', async () => {
      // Local servers (Ollama, LM Studio) often have no key — the fallback
      // must not force auth when there's nothing to decrypt.
      mockCustomProviderService.loadStoredApiKey.mockResolvedValue(undefined);
      await controller.probe(mockCtx, 'test-agent', {
        base_url: 'http://localhost:1234/v1',
        provider_id: 'cp-local',
      } as never);
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'http://localhost:1234/v1',
        undefined,
        undefined,
        undefined,
      );
    });

    it('skips loadStoredApiKey entirely when neither apiKey nor provider_id is sent', async () => {
      // Create-flow with a typo-and-clear: no key, no provider_id. The
      // controller must not call loadStoredApiKey for this path.
      await controller.probe(mockCtx, 'test-agent', {
        base_url: 'http://localhost:1234/v1',
      } as never);
      expect(mockCustomProviderService.loadStoredApiKey).not.toHaveBeenCalled();
      expect(mockCustomProviderService.probeModels).toHaveBeenCalledWith(
        'http://localhost:1234/v1',
        undefined,
        undefined,
        undefined,
      );
    });

    it('propagates NotFoundException from resolveAgent (unauthorized agent)', async () => {
      mockResolveAgent.resolve.mockRejectedValue(new NotFoundException('Agent not found'));
      await expect(
        controller.probe(mockCtx, 'other', {
          base_url: 'http://host.docker.internal:8000/v1',
        } as never),
      ).rejects.toThrow(NotFoundException);
      expect(mockCustomProviderService.probeModels).not.toHaveBeenCalled();
      expect(mockCustomProviderService.loadStoredApiKey).not.toHaveBeenCalled();
    });
  });
});
