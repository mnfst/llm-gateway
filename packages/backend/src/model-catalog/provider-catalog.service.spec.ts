import { bundledProviders } from './bundled-providers';
import type { ModelCatalogService } from './model-catalog.service';
import { ACME, catalogModel } from './model-catalog.testing';
import type { CatalogModelEntry, CatalogProviderEntry } from './model-catalog.types';
import { ProviderCatalogController } from './provider-catalog.controller';
import { ProviderCatalogService } from './provider-catalog.service';

function catalogMock(providers: CatalogProviderEntry[] | null, models: CatalogModelEntry[] = []) {
  return {
    providers: () => providers,
    version: () => 7,
    modelsFor: () => models,
  } as unknown as ModelCatalogService;
}

it('bundles the provider list shipped with the release', () => {
  expect(bundledProviders().size).toBeGreaterThan(10);
  expect(bundledProviders()).toBe(bundledProviders());
});

describe('ProviderCatalogService', () => {
  it('offers the live catalog, else the bundled list', () => {
    const live = new ProviderCatalogService(catalogMock([ACME], [catalogModel()])).list();
    expect(live).toMatchObject({ source: 'catalog', version: 7 });
    expect(live.providers[0]!.connections[0]).toMatchObject({
      connect: 'compatible',
      modelsFromCatalog: true,
    });
    const offline = new ProviderCatalogService(catalogMock(null)).list();
    expect(offline.source).toBe('bundled');
    expect(offline.providers.some((p) => p.id === 'openai')).toBe(true);
    expect(offline.providers.every((p) => p.connections.every((c) => !c.modelsFromCatalog))).toBe(
      true,
    );
  });

  it('is what the endpoint answers', () => {
    const service = new ProviderCatalogService(catalogMock([ACME], [catalogModel()]));
    expect(new ProviderCatalogController(service).list()).toEqual(service.list());
  });
});
