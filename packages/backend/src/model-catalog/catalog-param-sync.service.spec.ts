import { ProviderParamSpecService } from '../routing/routing-core/provider-param-spec.service';
import { CatalogParamSyncService } from './catalog-param-sync.service';
import { parseModelCatalog } from './model-catalog.parser';
import type { ModelCatalogService } from './model-catalog.service';
import type { ModelCatalog } from './model-catalog.types';

const param = (path: string, extra = {}) => ({
  path,
  type: 'number',
  label: path,
  description: 'What it does.',
  group: 'sampling',
  ...extra,
});

const catalog = (...models: Array<Record<string, unknown>>) =>
  parseModelCatalog({
    schema_version: 1,
    version: 1,
    providers: [
      { id: 'openai', name: 'OpenAI' },
      { id: 'moonshot', name: 'Moonshot' },
    ],
    models: models.map((m) => ({ auth_type: 'api_key', status: 'active', ...m })),
  });

describe('request parameters from the model catalog', () => {
  let publish: (catalog: ModelCatalog) => unknown;
  let specs: ProviderParamSpecService;

  beforeEach(() => {
    specs = new ProviderParamSpecService();
    const source = { onChange: (listener: typeof publish) => (publish = listener) };
    new CatalogParamSyncService(source as unknown as ModelCatalogService, specs).onModuleInit();
  });

  const paths = async (...route: Parameters<ProviderParamSpecService['getSpecs']>) =>
    (await specs.getSpecs(...route)).map((s) => s.path);

  it('replace those of modelparams.dev for the same model, and only for it', async () => {
    const other = await paths('openai', 'api_key', 'gpt-4o-mini');
    const capabilities = await specs.getCapabilities('openai', 'api_key', 'gpt-4o');
    publish(catalog({ provider: 'openai', id: 'gpt-4o', params: [param('min_p')] }));
    expect(await paths('openai', 'api_key', 'gpt-4o')).toEqual(['min_p']);
    expect(await paths('openai', 'api_key', 'gpt-4o-mini')).toEqual(other);
    expect(await specs.getCapabilities('openai', 'api_key', 'gpt-4o')).toEqual(capabilities);
  });

  it('describe a model modelparams.dev does not know, under both its ids', async () => {
    const kimi = { provider: 'moonshot', auth_type: 'subscription', id: 'kimi-k9' };
    publish(catalog({ ...kimi, wire_id: 'k9', params: [param('min_p')] }));
    expect(await paths('moonshot', 'subscription', 'k9')).toEqual(['min_p']);
    expect(await paths('moonshot', 'subscription', 'kimi-k9')).toEqual(['min_p']);
  });

  it('leave a model alone when they are missing or malformed, and go when it does', async () => {
    const before = await paths('openai', 'api_key', 'gpt-4o');
    publish(catalog({ provider: 'openai', id: 'gpt-4o' }));
    expect(await paths('openai', 'api_key', 'gpt-4o')).toEqual(before);
    publish(catalog({ provider: 'openai', id: 'gpt-4o', params: [{ path: 'min_p' }, 3] }));
    expect(await paths('openai', 'api_key', 'gpt-4o')).toEqual(before);
    publish(catalog({ provider: 'openai', id: 'gpt-4o', params: [param('min_p')] }));
    publish(catalog());
    expect(await paths('openai', 'api_key', 'gpt-4o')).toEqual(before);
  });
});
