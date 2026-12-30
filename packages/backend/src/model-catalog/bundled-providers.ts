import { BUNDLED_CATALOG_PROVIDERS } from './catalog-provider-seed.gen';
import { parseModelCatalog } from './model-catalog.parser';
import type { CatalogProviderEntry } from './model-catalog.types';

let bundled: ReadonlyMap<string, CatalogProviderEntry> | null = null;

/** The provider list shipped with this release by id, parsed once. */
export function bundledProviders(): ReadonlyMap<string, CatalogProviderEntry> {
  bundled ??= parseModelCatalog({
    schema_version: 1,
    ...BUNDLED_CATALOG_PROVIDERS,
    models: [],
  }).providers;
  return bundled;
}
