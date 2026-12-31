import 'reflect-metadata';
import { Repository } from 'typeorm';
import type { CustomProvider } from '../../entities/custom-provider.entity';
import { IngestEventBusService } from '../../common/services/ingest-event-bus.service';
import { settlePendingWork } from '../../common/utils/pending-work';
import { ModelPricingCacheService } from '../../model-prices/model-pricing-cache.service';
import { CUSTOM_PROVIDER_MODEL_LIMIT } from '../dto/custom-provider.dto';
import { ProviderService } from '../routing-core/provider.service';
import { RoutingCacheService } from '../routing-core/routing-cache.service';
import {
  CustomModelSyncService,
  MAX_LISTED_MODELS,
  REMOTE_SYNC_INTERVAL_MS,
} from './custom-model-sync.service';
import { CustomProviderService } from './custom-provider.service';

const named = (...names: string[]) => names.map((model_name) => ({ model_name }));

describe('CustomModelSyncService', () => {
  let row: CustomProvider;
  let connections: Array<{ provider: string; is_active: boolean }>;
  let repo: { find: jest.Mock; findOne: jest.Mock; update: jest.Mock; manager: unknown };
  let custom: Record<'loadStoredApiKey' | 'probeModels' | 'enrichCustomProviderModels', jest.Mock>;
  let cache: { invalidateTenant: jest.Mock };
  let pricing: { reload: jest.Mock };
  let bus: { emit: jest.Mock };
  let service: CustomModelSyncService;

  const names = () => row.models.map((m) => m.model_name);
  const lists = (...ids: string[]) => custom.probeModels.mockResolvedValue(named(...ids));

  beforeEach(() => {
    row = {
      id: 'cp1',
      tenant_id: 't1',
      name: 'LM Studio',
      base_url: 'http://localhost:1234/v1',
      api_kind: 'openai',
      models: named('a'),
      known_models: ['a', 'unticked'],
    } as CustomProvider;
    connections = [
      { provider: 'custom:cp1', is_active: true },
      { provider: 'custom:cp1', is_active: true },
      { provider: 'custom:off', is_active: false },
      { provider: 'openai', is_active: true },
    ];
    repo = {
      find: jest.fn(async () => [{ ...row }]),
      findOne: jest.fn(async () => ({ ...row })),
      update: jest.fn(async (_id: string, patch: Partial<CustomProvider>) => {
        row = { ...row, ...patch };
      }),
      manager: {
        transaction: (work: (m: unknown) => unknown) => work({ getRepository: () => repo }),
      },
    };
    custom = {
      loadStoredApiKey: jest.fn().mockResolvedValue('stored'),
      probeModels: jest.fn(),
      enrichCustomProviderModels: jest.fn((_name: string, models: unknown[]) => models),
    };
    cache = { invalidateTenant: jest.fn() };
    pricing = { reload: jest.fn().mockResolvedValue(undefined) };
    bus = { emit: jest.fn() };
    service = new CustomModelSyncService(
      repo as unknown as Repository<CustomProvider>,
      custom as unknown as CustomProviderService,
      { getProviders: async () => connections } as unknown as ProviderService,
      cache as unknown as RoutingCacheService,
      pricing as unknown as ModelPricingCacheService,
      bus as unknown as IngestEventBusService,
    );
  });
  afterEach(() => jest.useRealTimers());

  it('adds what a local server newly lists, free, and leaves unticked models out', async () => {
    custom.probeModels.mockResolvedValue([
      ...named('a', 'unticked'),
      { model_name: 'new', runtime_context_window: 4096, input_price_per_million_tokens: 3 },
    ]);
    expect(await service.syncTenant('t1')).toBe(true);
    expect(row.models).toEqual([
      { model_name: 'a' },
      {
        model_name: 'new',
        input_price_per_million_tokens: 0,
        output_price_per_million_tokens: 0,
        runtime_context_window: 4096,
      },
    ]);
    expect(row.known_models).toEqual(['a', 'unticked', 'new']);
    expect(custom.probeModels).toHaveBeenCalledTimes(1);
    expect(custom.probeModels).toHaveBeenCalledWith(row.base_url, 'stored', 'openai', 'LM Studio');
    expect(repo.findOne.mock.calls[0][0]).toMatchObject({ lock: { mode: 'pessimistic_write' } });
    expect(cache.invalidateTenant).toHaveBeenCalledWith('t1');
    expect(pricing.reload).toHaveBeenCalled();
    expect(bus.emit).toHaveBeenCalledWith('t1', 'routing');
  });

  it('reads a local server every time, and writes nothing when nothing is new', async () => {
    lists('a');
    expect(await service.syncTenant('t1')).toBe(false);
    expect(await service.syncTenant('t1')).toBe(false);
    expect(custom.probeModels).toHaveBeenCalledTimes(2);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('only notes the list on the first read', async () => {
    row.known_models = null;
    lists('a', 'b');
    expect(await service.syncTenant('t1')).toBe(false);
    expect(names()).toEqual(['a']);
    expect(row.known_models).toEqual(['a', 'b']);
    lists('a', 'b', 'c');
    expect(await service.syncTenant('t1')).toBe(true);
    expect(names()).toEqual(['a', 'c']);
  });

  it('reads a remote server at most every ten minutes, with the prices of its models', async () => {
    jest.useFakeTimers();
    row.name = 'My gateway';
    lists('a', 'b');
    expect(await service.syncTenant('t1')).toBe(true);
    expect(custom.enrichCustomProviderModels).toHaveBeenCalledWith('My gateway', named('b'));
    await service.syncTenant('t1');
    expect(custom.probeModels).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(REMOTE_SYNC_INTERVAL_MS);
    await service.syncTenant('t1');
    expect(custom.probeModels).toHaveBeenCalledTimes(2);
  });

  it('changes nothing when the server is off, lists nothing, or lists too much', async () => {
    custom.probeModels.mockRejectedValueOnce(new Error('refused')).mockRejectedValueOnce('odd');
    expect(await service.syncTenant('t1')).toBe(false);
    expect(await service.syncTenant('t1')).toBe(false);
    lists();
    expect(await service.syncTenant('t1')).toBe(false);
    lists(...Array.from({ length: MAX_LISTED_MODELS + 1 }, (_, i) => `m${i}`));
    expect(await service.syncTenant('t1')).toBe(false);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('drops what it read when the provider was deleted or moved meanwhile', async () => {
    lists('b');
    repo.findOne.mockResolvedValueOnce(null);
    expect(await service.syncTenant('t1')).toBe(false);
    repo.findOne.mockResolvedValueOnce({ ...row, base_url: 'http://elsewhere/v1' });
    expect(await service.syncTenant('t1')).toBe(false);
    repo.findOne.mockResolvedValueOnce({ ...row, api_kind: 'anthropic' });
    expect(await service.syncTenant('t1')).toBe(false);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('stops at the largest list a provider may have', async () => {
    row.models = named(...Array.from({ length: CUSTOM_PROVIDER_MODEL_LIMIT }, (_, i) => `m${i}`));
    lists('one-more');
    expect(await service.syncTenant('t1')).toBe(false);
    expect(row.models).toHaveLength(CUSTOM_PROVIDER_MODEL_LIMIT);
    expect(row.known_models).toContain('one-more');
  });

  it('does not look anything up without a connected custom provider', async () => {
    connections = [{ provider: 'openai', is_active: true }];
    expect(await service.syncTenant('t1')).toBe(false);
    expect(repo.find).not.toHaveBeenCalled();
  });

  it('notes the list after a save, once at a time, unless it is known', async () => {
    service.noteListed(row);
    expect(custom.loadStoredApiKey).not.toHaveBeenCalled();
    row.known_models = null;
    lists('a', 'b');
    service.noteListed(row);
    service.noteListed(row);
    await settlePendingWork(1000);
    expect(custom.probeModels).toHaveBeenCalledTimes(1);
    expect(row.known_models).toEqual(['a', 'b']);
  });
});
