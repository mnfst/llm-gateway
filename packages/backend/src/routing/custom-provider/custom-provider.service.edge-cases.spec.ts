import { IsNull } from 'typeorm';
// Edge-case coverage for CustomProviderService. Lives alongside the main
// spec to keep individual files under the 300-line limit. Focuses on
// scenarios that the broader spec doesn't already pin down:
//   - cache-eviction races where a custom provider reference outlives the
//     custom_providers row
//   - URL-validation failure surfaces propagating through every entry
//     point (create / update / probeModels)
jest.mock('../../common/utils/url-validation', () => ({
  validatePublicUrl: jest.fn(),
}));
jest.mock('../../common/utils/detect-self-hosted', () => ({
  isSelfHosted: jest.fn().mockReturnValue(false),
}));

import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { CustomProviderService } from './custom-provider.service';
import { CustomProvider } from '../../entities/custom-provider.entity';
import { ProviderService } from '../routing-core/provider.service';
import { RoutingCacheService } from '../routing-core/routing-cache.service';
import { IngestEventBusService } from '../../common/services/ingest-event-bus.service';
import { ModelPricingCacheService } from '../../model-prices/model-pricing-cache.service';
import { ModelsDevSyncService } from '../../database/models-dev-sync.service';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { validatePublicUrl } = require('../../common/utils/url-validation');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { isSelfHosted } = require('../../common/utils/detect-self-hosted');

function makeDeps(overrides: {
  findOneResults?: (CustomProvider | null)[];
  findResult?: CustomProvider[];
  cached?: CustomProvider[] | null;
}) {
  const findOne = jest.fn();
  const find = jest.fn().mockResolvedValue(overrides.findResult ?? []);
  const insert = jest.fn().mockResolvedValue(undefined);
  const save = jest.fn().mockResolvedValue(undefined);
  const remove = jest.fn().mockResolvedValue(undefined);

  const results = overrides.findOneResults ?? [];
  findOne.mockImplementation(() => Promise.resolve(results.shift() ?? null));

  // create()/remove() wrap their writes in repo.manager.transaction; resolve
  // getRepository() back to the same mock repo so assertions observe writes.
  const txManager = { getRepository: jest.fn(() => repo) };
  const transaction = jest.fn(async (cb: (manager: unknown) => Promise<unknown>) => cb(txManager));
  const repo = {
    findOne,
    find,
    insert,
    save,
    remove,
    manager: { transaction },
  } as unknown as Repository<CustomProvider>;
  const providerService = {
    upsertProvider: jest.fn().mockResolvedValue({ provider: {} }),
    removeProvider: jest.fn().mockResolvedValue(undefined),
    retagAuthType: jest.fn().mockResolvedValue(undefined),
  } as unknown as ProviderService;
  const getCustomProviders = jest.fn().mockReturnValue(overrides.cached ?? null);
  const setCustomProviders = jest.fn();
  const routingCache = {
    getCustomProviders,
    setCustomProviders,
    invalidateAgent: jest.fn(),
  } as unknown as RoutingCacheService;
  const pricingCache = {
    reload: jest.fn().mockResolvedValue(undefined),
  } as unknown as ModelPricingCacheService;

  const svc = new CustomProviderService(
    repo,
    providerService,
    routingCache,
    pricingCache,
    { emit: jest.fn() } as unknown as IngestEventBusService,
    undefined as unknown as ModelsDevSyncService,
  );

  return { svc, find, findOne, getCustomProviders, setCustomProviders };
}

describe('CustomProviderService edge cases', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (validatePublicUrl as jest.Mock).mockReset();
    (validatePublicUrl as jest.Mock).mockResolvedValue(undefined);
    (isSelfHosted as jest.Mock).mockReset();
    (isSelfHosted as jest.Mock).mockReturnValue(false);
  });

  describe('canonicalizeAgentMessageKeys with stale references', () => {
    it('handles a true cache miss (cache null + DB empty) by falling through to passthrough', async () => {
      // Distinct from `cached: []`: the cache itself returned no entry at all
      // (e.g. just after `invalidateAgent`), so list() has to hit the DB.
      // The DB also returns nothing — the provider was deleted from under
      // a still-pending message. The canonicalizer must pass the keys
      // through untouched rather than throw or invent canonical names.
      const { svc, find, setCustomProviders } = makeDeps({
        cached: null,
        findResult: [],
      });

      const result = await svc.canonicalizeAgentMessageKeys(
        'agent-1',
        'custom:deleted-uuid',
        'custom:deleted-uuid/some-model',
      );

      expect(result).toEqual({
        provider: 'custom:deleted-uuid',
        model: 'custom:deleted-uuid/some-model',
      });
      // The cache miss path must actually hit the DB and repopulate the
      // cache (with the empty result) so the next lookup is also cheap.
      expect(find).toHaveBeenCalledWith({ where: { tenant_id: 'agent-1', removed_at: IsNull() } });
      expect(setCustomProviders).toHaveBeenCalledWith('agent-1', []);
    });

    it('passes through when cache miss + DB has unrelated providers (UUID still gone)', async () => {
      // Cache cold, DB has *other* custom providers for the agent but not
      // the one being canonicalized. This is the realistic stale-pointer
      // case after a delete + invalidateAgent.
      const otherRow = {
        id: 'cp-still-here',
        user_id: 'agent-1',
        name: 'llama.cpp',
      } as unknown as CustomProvider;
      const { svc } = makeDeps({
        cached: null,
        findResult: [otherRow],
      });

      const result = await svc.canonicalizeAgentMessageKeys(
        'agent-1',
        'custom:deleted-uuid',
        'custom:deleted-uuid/foo',
      );

      // Other providers in the result must not bleed onto the deleted ID.
      expect(result).toEqual({
        provider: 'custom:deleted-uuid',
        model: 'custom:deleted-uuid/foo',
      });
    });
  });

  describe('URL validation failures', () => {
    const baseDto = {
      name: 'my-provider',
      base_url: 'http://bad.example',
      apiKey: 'sk-x',
      models: [
        {
          model_name: 'm1',
          input_price_per_million_tokens: 1,
          output_price_per_million_tokens: 1,
        },
      ],
    };

    it('rejects malformed URLs on create with BadRequestException carrying the validator message', async () => {
      (validatePublicUrl as jest.Mock).mockRejectedValue(new Error('Invalid URL format'));
      const { svc } = makeDeps({ findOneResults: [null] });
      // The service must wrap whatever the validator throws in a
      // BadRequestException — leaking the raw Error type would surface as
      // a 500 to the client, hiding the underlying user-input problem.
      await expect(svc.create('user-1', baseDto)).rejects.toThrow(BadRequestException);
      await expect(svc.create('user-1', baseDto)).rejects.toThrow(/Invalid URL format/);
    });

    it('rejects private-IP URLs on update in cloud mode', async () => {
      (validatePublicUrl as jest.Mock).mockRejectedValue(
        new Error('URLs pointing to private or internal networks are not allowed'),
      );
      const existing = { id: 'cp1', user_id: 'user-1', name: 'n' } as unknown as CustomProvider;
      const { svc } = makeDeps({ findOneResults: [existing] });
      await expect(
        svc.update('cp1', 'user-1', { base_url: 'http://192.168.1.10' }),
      ).rejects.toThrow(/private or internal networks/);
    });

    it('propagates malformed URL errors from probeModels as BadRequestException', async () => {
      (validatePublicUrl as jest.Mock).mockRejectedValue(new Error('Invalid URL format'));
      const { svc } = makeDeps({});
      await expect(svc.probeModels('not a url')).rejects.toThrow(BadRequestException);
      await expect(svc.probeModels('not a url')).rejects.toThrow(/Invalid URL format/);
    });

    it('passes allowPrivate=true to probeModels in self-hosted mode but still blocks bad URLs', async () => {
      (isSelfHosted as jest.Mock).mockReturnValue(true);
      (validatePublicUrl as jest.Mock).mockRejectedValue(
        new Error('Only http and https URLs are allowed'),
      );
      const { svc } = makeDeps({});
      await expect(svc.probeModels('ftp://internal.host/v1')).rejects.toThrow(BadRequestException);
      expect(validatePublicUrl).toHaveBeenLastCalledWith('ftp://internal.host/v1', {
        allowPrivate: true,
      });
    });
  });
});
