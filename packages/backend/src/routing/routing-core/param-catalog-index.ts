import type { AuthType, ProviderModelParamSpec, ProviderParamSpecCatalog } from 'manifest-shared';

type EntriesByName = Map<string, ProviderModelParamSpec[]>;

interface CatalogIndex {
  byModel: EntriesByName;
  byModelOrWireId: EntriesByName;
}

/**
 * The proxy looks parameters up for every request, and a catalog holds
 * thousands of entries. Each catalog is indexed once, on its first lookup, and
 * the index goes away with the catalog it was built from.
 */
const indexes = new WeakMap<ProviderParamSpecCatalog, CatalogIndex>();
const NO_ENTRIES: readonly ProviderModelParamSpec[] = [];

/**
 * The entries of a catalog with this auth type and model, whatever their
 * provider. They come in catalog order, so the first one that matches a
 * condition is the one a scan of the whole catalog would find.
 */
export function entriesByModel(
  catalog: ProviderParamSpecCatalog,
  authType: AuthType,
  model: string,
): readonly ProviderModelParamSpec[] {
  return indexOf(catalog).byModel.get(nameKey(authType, model)) ?? NO_ENTRIES;
}

/** Same as `entriesByModel`, for entries whose model or wire id is `name`. */
export function entriesByModelOrWireId(
  catalog: ProviderParamSpecCatalog,
  authType: AuthType,
  name: string,
): readonly ProviderModelParamSpec[] {
  return indexOf(catalog).byModelOrWireId.get(nameKey(authType, name)) ?? NO_ENTRIES;
}

function indexOf(catalog: ProviderParamSpecCatalog): CatalogIndex {
  const known = indexes.get(catalog);
  if (known) return known;
  const index: CatalogIndex = { byModel: new Map(), byModelOrWireId: new Map() };
  for (const entry of catalog) {
    const key = nameKey(entry.authType, entry.model);
    push(index.byModel, key, entry);
    push(index.byModelOrWireId, key, entry);
    if (entry.wireId && entry.wireId !== entry.model) {
      push(index.byModelOrWireId, nameKey(entry.authType, entry.wireId), entry);
    }
  }
  indexes.set(catalog, index);
  return index;
}

function nameKey(authType: AuthType, name: string): string {
  return `${authType}\u0000${name}`;
}

function push(index: EntriesByName, key: string, entry: ProviderModelParamSpec): void {
  const entries = index.get(key);
  if (entries) entries.push(entry);
  else index.set(key, [entry]);
}
