jest.mock('../auth/auth.instance', () => ({
  auth: { api: { signUpEmail: jest.fn() } },
}));

import { Test, TestingModule } from '@nestjs/testing';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';

describe('SetupController', () => {
  let controller: SetupController;
  let mockNeedsSetup: jest.Mock;
  let mockCreateFirstAdmin: jest.Mock;
  let mockGetEnabledSocialProviders: jest.Mock;
  let mockIsSelfHosted: jest.Mock;
  let mockRefreshOllama: jest.Mock;
  let mockLastKnownOllama: jest.Mock;
  let mockGetLocalLlmHost: jest.Mock;
  let mockIsEmailConfigured: jest.Mock;
  let mockIsMcpEnabled: jest.Mock;
  let mockIsSignupsEnabled: jest.Mock;

  beforeEach(async () => {
    mockNeedsSetup = jest.fn();
    mockCreateFirstAdmin = jest.fn();
    mockGetEnabledSocialProviders = jest.fn().mockReturnValue([]);
    mockIsSelfHosted = jest.fn().mockReturnValue(false);
    mockRefreshOllama = jest.fn();
    mockLastKnownOllama = jest.fn().mockReturnValue(false);
    mockGetLocalLlmHost = jest.fn().mockReturnValue('localhost');
    mockIsEmailConfigured = jest.fn().mockReturnValue(true);
    mockIsMcpEnabled = jest.fn().mockReturnValue(true);
    mockIsSignupsEnabled = jest.fn().mockReturnValue(true);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SetupController],
      providers: [
        {
          provide: SetupService,
          useValue: {
            needsSetup: mockNeedsSetup,
            createFirstAdmin: mockCreateFirstAdmin,
            getEnabledSocialProviders: mockGetEnabledSocialProviders,
            isSelfHosted: mockIsSelfHosted,
            refreshOllamaAvailability: mockRefreshOllama,
            lastKnownOllamaAvailable: mockLastKnownOllama,
            getLocalLlmHost: mockGetLocalLlmHost,
            isEmailConfigured: mockIsEmailConfigured,
            isMcpEnabled: mockIsMcpEnabled,
            isSignupsEnabled: mockIsSignupsEnabled,
          },
        },
      ],
    }).compile();

    controller = module.get<SetupController>(SetupController);
  });

  describe('getStatus', () => {
    it('reports mcpEnabled=false when the install runs without the MCP server', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsMcpEnabled.mockReturnValue(false);
      const result = await controller.getStatus();
      expect(result.mcpEnabled).toBe(false);
    });

    it('reports signupsEnabled=false when registration is closed', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsSignupsEnabled.mockReturnValue(false);
      const result = await controller.getStatus();
      expect(result.signupsEnabled).toBe(false);
    });

    it('returns needsSetup=true with empty socialProviders in cloud mode', async () => {
      mockNeedsSetup.mockResolvedValue(true);
      const result = await controller.getStatus();
      expect(result).toEqual({
        needsSetup: true,
        socialProviders: [],
        isSelfHosted: false,
        ollamaAvailable: false,
        localLlmHost: 'localhost',
        emailConfigured: true,
        mcpEnabled: true,
        signupsEnabled: true,
      });
    });

    it('returns needsSetup=false with empty socialProviders in cloud mode', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      const result = await controller.getStatus();
      expect(result).toEqual({
        needsSetup: false,
        socialProviders: [],
        isSelfHosted: false,
        ollamaAvailable: false,
        localLlmHost: 'localhost',
        emailConfigured: true,
        mcpEnabled: true,
        signupsEnabled: true,
      });
    });

    it('includes enabled social providers in the response', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockGetEnabledSocialProviders.mockReturnValue(['google', 'github']);
      const result = await controller.getStatus();
      expect(result).toEqual({
        needsSetup: false,
        socialProviders: ['google', 'github'],
        isSelfHosted: false,
        ollamaAvailable: false,
        localLlmHost: 'localhost',
        emailConfigured: true,
        mcpEnabled: true,
        signupsEnabled: true,
      });
    });

    it('returns isSelfHosted=true in the self-hosted version', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsSelfHosted.mockReturnValue(true);
      const result = await controller.getStatus();
      expect(result).toEqual({
        needsSetup: false,
        socialProviders: [],
        isSelfHosted: true,
        ollamaAvailable: false,
        localLlmHost: 'localhost',
        emailConfigured: true,
        mcpEnabled: true,
        signupsEnabled: true,
      });
    });

    it('returns ollamaAvailable=true in the self-hosted version when the last probe succeeded', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsSelfHosted.mockReturnValue(true);
      mockLastKnownOllama.mockReturnValue(true);
      const result = await controller.getStatus();
      expect(result).toEqual({
        needsSetup: false,
        socialProviders: [],
        isSelfHosted: true,
        ollamaAvailable: true,
        localLlmHost: 'localhost',
        emailConfigured: true,
        mcpEnabled: true,
        signupsEnabled: true,
      });
    });

    it('returns host.docker.internal as localLlmHost when running inside Docker', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsSelfHosted.mockReturnValue(true);
      mockGetLocalLlmHost.mockReturnValue('host.docker.internal');
      const result = await controller.getStatus();
      expect(result.localLlmHost).toBe('host.docker.internal');
    });

    it('reports emailConfigured=false when no email provider is set', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsEmailConfigured.mockReturnValue(false);
      const result = await controller.getStatus();
      expect(result.emailConfigured).toBe(false);
    });

    it('starts the Ollama probe before the user count and never waits for it', async () => {
      mockIsSelfHosted.mockReturnValue(true);
      mockRefreshOllama.mockImplementation(() => {
        mockLastKnownOllama.mockReturnValue(true);
        return new Promise(() => {}); // awaiting this would hang the request
      });
      mockNeedsSetup.mockImplementation(async () => {
        expect(mockRefreshOllama).toHaveBeenCalledTimes(1);
        return false;
      });
      const result = await controller.getStatus();
      expect(result.ollamaAvailable).toBe(true);
    });

    it('skips Ollama check in cloud mode (always false)', async () => {
      mockNeedsSetup.mockResolvedValue(false);
      mockIsSelfHosted.mockReturnValue(false);
      const result = await controller.getStatus();
      expect(result.ollamaAvailable).toBe(false);
      expect(mockRefreshOllama).not.toHaveBeenCalled();
    });
  });

  describe('createAdmin', () => {
    const dto = {
      email: 'founder@example.com',
      name: 'Founder',
      password: 'secret-password',
    };

    it('delegates to service and returns ok', async () => {
      mockCreateFirstAdmin.mockResolvedValue(undefined);
      const result = await controller.createAdmin(dto);

      expect(result).toEqual({ ok: true });
      expect(mockCreateFirstAdmin).toHaveBeenCalledWith(dto);
    });

    it('propagates service errors', async () => {
      mockCreateFirstAdmin.mockRejectedValue(new Error('already exists'));
      await expect(controller.createAdmin(dto)).rejects.toThrow('already exists');
    });
  });
});
