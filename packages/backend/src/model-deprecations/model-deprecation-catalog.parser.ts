import {
  MODEL_DEPRECATION_OUTCOMES,
  type CatalogModel,
  type CatalogProvider,
  type ModelDeprecationCatalog,
  type ModelDeprecationOutcome,
} from './model-deprecation.types';

export const SUPPORTED_CATALOG_VERSION = 1;
export const DEFAULT_IMMINENT_DAYS = 30;
const MAX_IMMINENT_DAYS = 3650;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type JsonRecord = Record<string, unknown>;

/**
 * Validate a catalogue document and index it for lookups. Throws with the
 * reason when the document cannot be trusted, so the caller keeps its previous
 * copy. Unknown fields are ignored. An entry whose `outcome` this version does
 * not know is skipped: no level can be computed for it, and showing nothing is
 * safer than guessing.
 */
export function parseModelDeprecationCatalog(raw: unknown): ModelDeprecationCatalog {
  if (!isRecord(raw)) throw new Error('the document is not a JSON object');
  if (raw.version !== SUPPORTED_CATALOG_VERSION) {
    throw new Error(`unsupported version ${JSON.stringify(raw.version) ?? 'undefined'}`);
  }
  if (!Array.isArray(raw.providers)) throw new Error('"providers" is not an array');
  if (!Array.isArray(raw.models)) throw new Error('"models" is not an array');

  const providers = indexProviders(raw.providers.map(parseProvider));
  const { modelsByProvider, modelCount } = indexModels(raw.models, providers);
  return {
    generatedAt: typeof raw.generated_at === 'string' ? raw.generated_at : null,
    imminentDays: parseImminentDays(raw.imminent_days),
    providers,
    providerSlugByAlias: indexAliases(providers),
    modelsByProvider,
    modelCount,
  };
}

function parseImminentDays(raw: unknown): number {
  if (raw === undefined) return DEFAULT_IMMINENT_DAYS;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > MAX_IMMINENT_DAYS) {
    throw new Error('"imminent_days" is not a whole number of days');
  }
  return raw;
}

function parseProvider(raw: unknown, index: number): CatalogProvider {
  const where = `providers[${index}]`;
  if (!isRecord(raw)) throw new Error(`${where} is not an object`);
  if (!Array.isArray(raw.aliases) || !raw.aliases.every(isNonEmptyString)) {
    throw new Error(`${where}.aliases is not a list of strings`);
  }
  return {
    slug: requireString(raw, 'slug', where),
    name: requireString(raw, 'name', where),
    aliases: raw.aliases.map((alias) => alias.trim().toLowerCase()),
    url: optionalUrl(raw, where),
  };
}

function indexProviders(list: CatalogProvider[]): Map<string, CatalogProvider> {
  const providers = new Map<string, CatalogProvider>();
  for (const provider of list) {
    if (providers.has(provider.slug)) {
      throw new Error(`provider "${provider.slug}" is listed twice`);
    }
    providers.set(provider.slug, provider);
  }
  return providers;
}

/**
 * A provider answers to its own slug and to its aliases. A name claimed by two
 * catalogue providers resolves to neither: the gateway could not tell which
 * one a route means.
 */
function indexAliases(providers: ReadonlyMap<string, CatalogProvider>): Map<string, string> {
  const slugByAlias = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const provider of providers.values()) {
    for (const alias of new Set([provider.slug, ...provider.aliases])) {
      if (slugByAlias.has(alias)) ambiguous.add(alias);
      slugByAlias.set(alias, provider.slug);
    }
  }
  for (const alias of ambiguous) slugByAlias.delete(alias);
  return slugByAlias;
}

function indexModels(
  list: unknown[],
  providers: ReadonlyMap<string, CatalogProvider>,
): Pick<ModelDeprecationCatalog, 'modelsByProvider' | 'modelCount'> {
  const modelsByProvider = new Map<string, Map<string, CatalogModel>>();
  let modelCount = 0;
  list.forEach((raw, index) => {
    const model = parseModel(raw, index);
    if (!model) return;
    if (!providers.has(model.provider)) {
      throw new Error(`models[${index}] names the unknown provider "${model.provider}"`);
    }
    const models = modelsByProvider.get(model.provider) ?? new Map<string, CatalogModel>();
    modelsByProvider.set(model.provider, models);
    const key = model.model.toLowerCase();
    if (models.has(key)) return;
    models.set(key, model);
    modelCount += 1;
  });
  return { modelsByProvider, modelCount };
}

function parseModel(raw: unknown, index: number): CatalogModel | null {
  const where = `models[${index}]`;
  if (!isRecord(raw)) throw new Error(`${where} is not an object`);
  const provider = requireString(raw, 'provider', where);
  const model = requireString(raw, 'model', where).trim();
  if (!isNonEmptyString(raw.outcome)) throw new Error(`${where}.outcome is not a string`);
  if (!isOutcome(raw.outcome)) return null;
  return {
    provider,
    model,
    outcome: raw.outcome,
    announced_on: optionalDate(raw, 'announced_on', where),
    shutdown_on: optionalDate(raw, 'shutdown_on', where),
    replacement: optionalText(raw, 'replacement', where),
    url: optionalUrl(raw, where),
  };
}

function requireString(raw: JsonRecord, field: string, where: string): string {
  const value = raw[field];
  if (!isNonEmptyString(value)) throw new Error(`${where}.${field} is not a string`);
  return value;
}

function optionalText(raw: JsonRecord, field: string, where: string): string | null {
  const value = raw[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new Error(`${where}.${field} is not a string`);
  return value.trim() || null;
}

function optionalDate(raw: JsonRecord, field: string, where: string): string | null {
  const value = raw[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !isCalendarDate(value)) {
    throw new Error(`${where}.${field} is not a YYYY-MM-DD date`);
  }
  return value;
}

/** Only http(s) links are kept: the dashboard renders the value as a link target. */
function optionalUrl(raw: JsonRecord, where: string): string | null {
  const value = optionalText(raw, 'url', where);
  if (value === null) return null;
  if (!isHttpUrl(value)) throw new Error(`${where}.url is not an http(s) URL`);
  return value;
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/** True for a real calendar day, so `2027-02-30` is refused. */
function isCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isOutcome(value: string): value is ModelDeprecationOutcome {
  return (MODEL_DEPRECATION_OUTCOMES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
