import type { TenantProvider } from '../entities/tenant-provider.entity';
import { CatalogConnectionSyncService } from './catalog-connection-sync.service';
import { catalogModelList } from './catalog-model-additions';
import { catalogModel } from './model-catalog.testing';

const REGION = 'openai:https://api.acme.ai/v1';

function setup(rows: Partial<TenantProvider>[], models = [catalogModel()]) {
  const catalog = { modelsFor: jest.fn(() => models), onChange: jest.fn() };
  const discoverModels = jest.fn().mockResolvedValue([]);
  const sync = new CatalogConnectionSyncService(
    catalog as never,
    { discoverModels } as never,
    { find: jest.fn().mockResolvedValue(rows) } as never,
  );
  const { logger } = sync as unknown as { logger: { warn: () => void; log: () => void } };
  jest.spyOn(logger, 'warn').mockImplementation();
  jest.spyOn(logger, 'log').mockImplementation();
  return { sync, catalog, discoverModels };
}

const row = (id: string, extra: Partial<TenantProvider> = {}): Partial<TenantProvider> => ({
  id,
  provider: 'acme',
  auth_type: 'api_key',
  region: REGION,
  cached_models: [],
  ...extra,
});

describe('CatalogConnectionSyncService', () => {
  it('updates the connections whose list changed, and nothing else', async () => {
    const { sync, catalog, discoverModels } = setup([
      row('stale'),
      row('failing'),
      row('current', { cached_models: catalogModelList([catalogModel()], 'acme', 'api_key') }),
      row('built-in', { provider: 'openai' }),
    ]);
    discoverModels.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('gone'));
    sync.onModuleInit();
    const listener = catalog.onChange.mock.calls[0]![0] as () => Promise<number>;
    expect(await listener()).toBe(1);
    expect(discoverModels.mock.calls.map(([r]) => r.id)).toEqual(['stale', 'failing']);
  });

  it('leaves a connection alone when the catalog has no models for it', async () => {
    const { sync, discoverModels } = setup([row('kept')], []);
    expect(await sync.sync()).toBe(0);
    expect(discoverModels).not.toHaveBeenCalled();
  });
});
