import { ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpenaiOauthController } from './openai-oauth.controller';
import { OpenaiOauthService } from './openai-oauth.service';
import { ResolveAgentService } from '../../routing-core/resolve-agent.service';
import { ProviderKeyService } from '../../routing-core/provider-key.service';
import { ProviderService } from '../../routing-core/provider.service';
import { Request, Response } from 'express';

describe('OpenaiOauthController', () => {
  let controller: OpenaiOauthController;
  let oauthService: jest.Mocked<OpenaiOauthService>;
  let resolveAgent: jest.Mocked<ResolveAgentService>;
  let providerKeyService: jest.Mocked<ProviderKeyService>;
  let providerService: jest.Mocked<ProviderService>;
  let configService: jest.Mocked<ConfigService>;

  beforeEach(() => {
    oauthService = {
      generateAuthorizationUrl: jest.fn(),
      revokeToken: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<OpenaiOauthService>;

    resolveAgent = {
      resolve: jest.fn(),
    } as unknown as jest.Mocked<ResolveAgentService>;

    providerKeyService = {
      getProviderKeys: jest.fn(),
    } as unknown as jest.Mocked<ProviderKeyService>;

    providerService = {
      removeProvider: jest.fn().mockResolvedValue({ notifications: [] }),
    } as unknown as jest.Mocked<ProviderService>;

    configService = {
      get: jest.fn().mockReturnValue(undefined),
    } as unknown as jest.Mocked<ConfigService>;

    controller = new OpenaiOauthController(
      oauthService,
      resolveAgent,
      providerKeyService,
      providerService,
      configService,
    );
  });

  describe('authorize', () => {
    it('resolves agent and returns authorize URL', async () => {
      resolveAgent.resolve.mockResolvedValue({ id: 'agent-id-1', tenant_id: 'tenant-1' } as never);
      oauthService.generateAuthorizationUrl.mockResolvedValue('https://auth.openai.com/oauth/...');

      const req = {
        protocol: 'http',
        get: jest.fn().mockReturnValue('localhost:3001'),
      } as unknown as Request;

      const result = await controller.authorize(
        'my-agent',
        { tenantId: 'tenant-1', userId: 'user-1' } as never,
        req,
        ' Work ',
      );

      expect(resolveAgent.resolve).toHaveBeenCalledWith('tenant-1', 'my-agent', {
        allowPlayground: true,
      });
      expect(oauthService.generateAuthorizationUrl).toHaveBeenCalledWith(
        'agent-id-1',
        'tenant-1',
        'http://localhost:3001',
        'user-1',
        'Work',
        undefined,
      );
      expect(result).toEqual({ url: 'https://auth.openai.com/oauth/...' });
    });
  });

  describe('revoke', () => {
    it('throws 400 when agentName is missing', async () => {
      await expect(
        controller.revoke(undefined as unknown as string, undefined, {
          tenantId: 'tenant-1',
          userId: 'user-1',
        } as never),
      ).rejects.toThrow(HttpException);
    });

    it('throws 400 when agentName is empty string', async () => {
      await expect(
        controller.revoke('', undefined, { tenantId: 'tenant-1', userId: 'user-1' } as never),
      ).rejects.toThrow(HttpException);
    });

    it('revokes every active OpenAI subscription key when no label is provided', async () => {
      resolveAgent.resolve.mockResolvedValue({ id: 'agent-id-1', tenant_id: 'tenant-1' } as never);
      providerKeyService.getProviderKeys.mockResolvedValue([
        {
          id: 'key-1',
          label: 'Default',
          priority: 0,
          apiKey: JSON.stringify({ t: 'access-tok', r: 'refresh-tok', e: Date.now() + 3600000 }),
          region: null,
        },
        {
          id: 'key-2',
          label: 'Key 2',
          priority: 1,
          apiKey: JSON.stringify({ t: 'access-2', r: 'refresh-2', e: Date.now() + 3600000 }),
          region: null,
        },
      ]);

      const result = await controller.revoke('my-agent', undefined, {
        tenantId: 'tenant-1',
        userId: 'user-1',
      } as never);

      expect(providerKeyService.getProviderKeys).toHaveBeenCalledWith(
        'tenant-1',
        'openai',
        'subscription',
      );
      expect(oauthService.revokeToken).toHaveBeenCalledWith('access-tok');
      expect(oauthService.revokeToken).toHaveBeenCalledWith('refresh-tok');
      expect(oauthService.revokeToken).toHaveBeenCalledWith('access-2');
      expect(oauthService.revokeToken).toHaveBeenCalledWith('refresh-2');
      expect(providerService.removeProvider).toHaveBeenCalledWith(
        'agent-id-1',
        'tenant-1',
        'openai',
        'subscription',
        undefined,
      );
      expect(result).toEqual({ ok: true, notifications: [] });
    });

    it('rejects repeated label query parameters', async () => {
      await expect(
        controller.revoke('my-agent', ['Key 1', 'Key 2'], {
          tenantId: 'tenant-1',
          userId: 'user-1',
        } as never),
      ).rejects.toMatchObject({
        message: 'label query parameter must be a string',
        status: HttpStatus.BAD_REQUEST,
      });
      expect(resolveAgent.resolve).not.toHaveBeenCalled();
      expect(providerKeyService.getProviderKeys).not.toHaveBeenCalled();
      expect(providerService.removeProvider).not.toHaveBeenCalled();
    });

    it('returns ok even when no stored token exists', async () => {
      resolveAgent.resolve.mockResolvedValue({ id: 'agent-id-1', tenant_id: 'tenant-1' } as never);
      providerKeyService.getProviderKeys.mockResolvedValue([]);

      const result = await controller.revoke('my-agent', undefined, {
        tenantId: 'tenant-1',
        userId: 'user-1',
      } as never);

      expect(oauthService.revokeToken).not.toHaveBeenCalled();
      expect(providerService.removeProvider).toHaveBeenCalledWith(
        'agent-id-1',
        'tenant-1',
        'openai',
        'subscription',
        undefined,
      );
      expect(result).toEqual({ ok: true, notifications: [] });
    });

    it('keeps the tokens valid when the disconnect is refused', async () => {
      resolveAgent.resolve.mockResolvedValue({ id: 'agent-id-1', tenant_id: 'tenant-1' } as never);
      providerKeyService.getProviderKeys.mockResolvedValue([
        {
          id: 'key-1',
          label: 'Default',
          priority: 0,
          apiKey: JSON.stringify({ t: 'access-tok', r: 'refresh-tok', e: Date.now() + 3600000 }),
          region: null,
        },
      ]);
      providerService.removeProvider.mockRejectedValue(new ConflictException('still routed'));

      await expect(
        controller.revoke('my-agent', undefined, {
          tenantId: 'tenant-1',
          userId: 'user-1',
        } as never),
      ).rejects.toThrow('still routed');

      expect(oauthService.revokeToken).not.toHaveBeenCalled();
    });

    it('returns ok when token blob is not valid JSON', async () => {
      resolveAgent.resolve.mockResolvedValue({ id: 'agent-id-1', tenant_id: 'tenant-1' } as never);
      providerKeyService.getProviderKeys.mockResolvedValue([
        { id: 'key-1', label: 'Default', priority: 0, apiKey: 'not-json', region: null },
      ]);

      const result = await controller.revoke('my-agent', undefined, {
        tenantId: 'tenant-1',
        userId: 'user-1',
      } as never);

      expect(oauthService.revokeToken).not.toHaveBeenCalled();
      expect(providerService.removeProvider).toHaveBeenCalledWith(
        'agent-id-1',
        'tenant-1',
        'openai',
        'subscription',
        undefined,
      );
      expect(result).toEqual({ ok: true, notifications: [] });
    });
  });

  describe('done', () => {
    let res: jest.Mocked<Response>;

    beforeEach(() => {
      res = {
        setHeader: jest.fn(),
        send: jest.fn(),
      } as unknown as jest.Mocked<Response>;
    });

    it('returns success HTML when ok=1 with nonce-based CSP', () => {
      controller.done('1', res);

      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/html');
      const cspCall = res.setHeader.mock.calls.find((c) => c[0] === 'Content-Security-Policy');
      expect(cspCall).toBeDefined();
      expect(cspCall![1]).toMatch(/^default-src 'none'; script-src 'nonce-[A-Za-z0-9+/=]+'$/);
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('manifest-oauth-success'));
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('Login successful'));
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('BroadcastChannel'));
      // Script tag should include the nonce
      const html = res.send.mock.calls[0][0] as string;
      expect(html).toMatch(/nonce="[A-Za-z0-9+/=]+"/);
    });

    it('returns error HTML when ok=0 with nonce-based CSP', () => {
      controller.done('0', res);

      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/html');
      const cspCall = res.setHeader.mock.calls.find((c) => c[0] === 'Content-Security-Policy');
      expect(cspCall).toBeDefined();
      expect(cspCall![1]).toMatch(/^default-src 'none'; script-src 'nonce-[A-Za-z0-9+/=]+'$/);
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('manifest-oauth-error'));
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('Login failed'));
      expect(res.send).toHaveBeenCalledWith(expect.stringContaining('BroadcastChannel'));
    });
  });
});
