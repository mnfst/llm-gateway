import { Test, TestingModule } from '@nestjs/testing';
import { CachedProviderKey, RoutingCacheService } from './routing-core/routing-cache.service';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { CustomProvider } from '../entities/custom-provider.entity';
import { SpecificityAssignment } from '../entities/specificity-assignment.entity';

const providerKey = (label: string, apiKey: string | null = 'sk-test'): CachedProviderKey => ({
  id: label,
  label,
  priority: 0,
  apiKey,
  region: null,
});

describe('RoutingCacheService', () => {
  let service: RoutingCacheService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RoutingCacheService],
    }).compile();

    service = module.get<RoutingCacheService>(RoutingCacheService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('getProviders', () => {
    it('returns null after TTL expires', () => {
      jest.useFakeTimers();
      const providers = [{ id: 'up-1', provider: 'openai' }] as TenantProvider[];
      service.setProviders('agent-1', providers);

      jest.advanceTimersByTime(120_001);

      expect(service.getProviders('agent-1')).toBeNull();
    });
  });

  describe('getCustomProviders', () => {
    it('returns null after TTL expires', () => {
      jest.useFakeTimers();
      const cps = [{ id: 'cp-1', name: 'Groq' }] as CustomProvider[];
      service.setCustomProviders('agent-1', cps);

      jest.advanceTimersByTime(120_001);

      expect(service.getCustomProviders('agent-1')).toBeNull();
    });
  });

  describe('getProviderKeys', () => {
    it('returns undefined after TTL expires', () => {
      jest.useFakeTimers();
      service.setProviderKeys('user-1', 'openai', [providerKey('Default', 'sk-test-123')]);

      jest.advanceTimersByTime(120_001);

      expect(service.getProviderKeys('user-1', 'openai')).toBeUndefined();
    });

    it('isolates chains by provider', () => {
      service.setProviderKeys('user-1', 'openai', [providerKey('Default', 'sk-openai')]);
      service.setProviderKeys('user-1', 'anthropic', [providerKey('Default', 'sk-ant')]);

      expect(service.getProviderKeys('user-1', 'openai')?.[0].apiKey).toBe('sk-openai');
      expect(service.getProviderKeys('user-1', 'anthropic')?.[0].apiKey).toBe('sk-ant');
    });
  });

  describe('invalidateAgent', () => {
    it('leaves the user-global key chain intact (only agent-scoped entries cleared)', () => {
      service.setProviderKeys('user-1', 'openai', [providerKey('Default', 'sk-global')]);
      service.setProviderKeys(
        'user-1',
        'openai',
        [providerKey('Default', 'sk-agent')],
        undefined,
        'agent-1',
      );

      service.invalidateAgent('agent-1');

      expect(service.getProviderKeys('user-1', 'openai', undefined, 'agent-1')).toBeUndefined();
      expect(service.getProviderKeys('user-1', 'openai')?.[0].apiKey).toBe('sk-global');
    });
  });

  describe('getSpecificity', () => {
    it('returns null after TTL expires', () => {
      jest.useFakeTimers();
      const assignments = [{ id: 'sa-1', category: 'coding' }] as SpecificityAssignment[];
      service.setSpecificity('agent-1', assignments);

      jest.advanceTimersByTime(120_001);

      expect(service.getSpecificity('agent-1')).toBeNull();
    });
  });

  describe('tenant invalidation listeners', () => {
    it('fires registered listeners with the tenantId on invalidateTenant', () => {
      const listener = jest.fn();
      service.addTenantInvalidationListener(listener);

      service.invalidateTenant('tenant-1');

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith('tenant-1');
    });

    it('keeps invalidating and reaches later listeners when one throws', () => {
      const failing = jest.fn(() => {
        throw new Error('boom');
      });
      const next = jest.fn();
      service.addTenantInvalidationListener(failing);
      service.addTenantInvalidationListener(next);

      expect(() => service.invalidateTenant('tenant-2')).not.toThrow();
      expect(next).toHaveBeenCalledWith('tenant-2');
    });

    it('does not fire agent listeners on a tenant invalidation', () => {
      const agentListener = jest.fn();
      service.addInvalidationListener(agentListener);

      service.invalidateTenant('tenant-3');

      expect(agentListener).not.toHaveBeenCalled();
    });
  });
});
