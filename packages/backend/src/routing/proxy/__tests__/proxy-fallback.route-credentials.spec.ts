import type { Repository } from 'typeorm';
import type { CustomProvider } from '../../../entities/custom-provider.entity';
import type { ModelPricingCacheService } from '../../../model-prices/model-pricing-cache.service';
import type { AutofixService } from '../../autofix/autofix.service';
import type { AgentModelParamsService } from '../../routing-core/agent-model-params.service';
import type { ProviderKeyService } from '../../routing-core/provider-key.service';
import type { ProviderParamSpecService } from '../../routing-core/provider-param-spec.service';
import type { CopilotTokenService } from '../copilot-token.service';
import type { ProviderClient } from '../provider-client';
import { ProxyFallbackService } from '../proxy-fallback.service';
import { ReasoningContentCache } from '../reasoning-content-cache';

/** Credentials of one route, for a caller outside the fallback chain (a workflow step). */
describe('ProxyFallbackService.resolveCredentialsForRoute', () => {
  const selectProviderKey = jest.fn();
  const getProviderApiKey = jest.fn();
  const unwrapOpenai = jest.fn();
  const unwrapOther = jest.fn();
  const forward = jest.fn();
  const other = { unwrapToken: unwrapOther } as never;
  const service = new ProxyFallbackService(
    { selectProviderKey, getProviderApiKey } as unknown as ProviderKeyService,
    { findOne: jest.fn() } as unknown as Repository<CustomProvider>,
    { unwrapToken: unwrapOpenai } as never,
    other,
    other,
    other,
    other,
    other,
    { forward } as unknown as ProviderClient,
    {} as CopilotTokenService,
    {} as ModelPricingCacheService,
    {} as AgentModelParamsService,
    {} as ProviderParamSpecService,
    new ReasoningContentCache(),
    {} as AutofixService,
  );
  const args = {
    agentId: 'agent-1',
    tenantId: 'tenant-1',
    provider: 'openai',
    authType: 'api_key' as const,
    providerKeyLabel: 'Work',
  };

  beforeEach(() => {
    jest.resetAllMocks();
    selectProviderKey.mockResolvedValue({
      apiKey: 'sk-work',
      id: 'tp-1',
      region: 'eu',
      label: 'Work',
      priority: 0,
    });
  });

  it('answers the key of the connection the route names, for this key and tenant', async () => {
    expect(await service.resolveCredentialsForRoute(args)).toMatchObject({
      ok: true,
      apiKey: 'sk-work',
      rawApiKey: 'sk-work',
      providerRegion: 'eu',
      tenantProviderId: 'tp-1',
      keyLabel: 'Work',
    });
    expect(selectProviderKey).toHaveBeenCalledWith(
      'tenant-1',
      'openai',
      'api_key',
      'Work',
      'agent-1',
    );
    expect(unwrapOpenai).not.toHaveBeenCalled();
    expect(forward).not.toHaveBeenCalled();
  });

  it('answers the access token of a subscription, through the sign-in of its provider', async () => {
    unwrapOpenai.mockResolvedValue('access-token');
    const subscription = {
      ...args,
      authType: 'subscription' as const,
      providerKeyLabel: undefined,
    };
    expect(await service.resolveCredentialsForRoute(subscription)).toMatchObject({
      ok: true,
      apiKey: 'access-token',
      rawApiKey: 'sk-work',
      keyLabel: 'Work',
    });
    // An unpinned subscription is pinned to the connection that was selected.
    expect(unwrapOpenai).toHaveBeenCalledWith('sk-work', 'agent-1', 'tenant-1', 'Work');
    expect(unwrapOther).not.toHaveBeenCalled();
  });

  it.each([
    ['the key has no connection for the route', null],
    ['the connection holds no key', { apiKey: null, id: 'tp-1', region: null, label: 'Work' }],
  ])('answers a failure, not an exception, when %s', async (_, key) => {
    selectProviderKey.mockResolvedValue(key);
    expect(await service.resolveCredentialsForRoute(args)).toEqual({
      ok: false,
      reason: 'no_provider_key',
      tenantProviderId: null,
    });
  });
});
