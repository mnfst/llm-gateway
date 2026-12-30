import { isIP } from 'node:net';
import { MODEL_MODALITIES, type AuthType, type ModelModality } from 'manifest-shared';
import type {
  CatalogConnectionEntry,
  CatalogModelEntry,
  CatalogProviderEntry,
  ModelCatalog,
} from './model-catalog.types';

const AUTH_TYPES: readonly AuthType[] = ['api_key', 'subscription', 'local'];
const LISTED_AUTH_TYPES: readonly AuthType[] = ['api_key', 'subscription'];
const STATUSES = new Set(['active', 'deprecated', 'retired']);
const MODALITIES = new Set<string>(MODEL_MODALITIES);
const ID_RE = /^\S{1,255}$/;
const LOGO_RE = /^data:image\/(svg\+xml|png|webp);base64,[A-Za-z0-9+/]+=*$/;

export function catalogKey(provider: string, authType: string): string {
  return `${provider.toLowerCase()}|${authType}`;
}

/**
 * Validate an untrusted catalog document. A document that is not schema
 * version 1 throws (the caller keeps its previous copy); a single malformed
 * entry is dropped, so one bad row never hides the rest of the catalog.
 * Hidden models never reach the gateway, and `hidden` is not accepted here.
 */
export function parseModelCatalog(raw: unknown): ModelCatalog {
  if (!isRecord(raw) || raw.schema_version !== 1) {
    throw new Error('not a version 1 model catalog');
  }
  if (
    !Number.isInteger(raw.version) ||
    !isDate(raw.generated_at) ||
    !Array.isArray(raw.providers) ||
    !Array.isArray(raw.models)
  ) {
    throw new Error('the model catalog is missing its version, date, providers or models');
  }
  const providers = new Map<string, CatalogProviderEntry>();
  for (const entry of raw.providers) {
    const provider = parseProvider(entry);
    if (provider) providers.set(provider.id.toLowerCase(), provider);
  }
  const models = new Map<string, CatalogModelEntry[]>();
  let modelCount = 0;
  for (const entry of raw.models) {
    const model = parseModel(entry);
    if (!model || !providers.has(model.provider.toLowerCase())) continue;
    const key = catalogKey(model.provider, model.authType);
    const listed = models.get(key);
    if (listed) listed.push(model);
    else models.set(key, [model]);
    modelCount++;
  }
  return {
    version: raw.version as number,
    generatedAt: raw.generated_at,
    providers,
    models,
    modelCount,
  };
}

function parseProvider(raw: unknown): CatalogProviderEntry | null {
  if (!isRecord(raw) || !isId(raw.id) || typeof raw.name !== 'string') return null;
  const connections = Array.isArray(raw.connections) ? raw.connections : [];
  return {
    id: raw.id,
    name: raw.name,
    aliases: Array.isArray(raw.aliases) ? raw.aliases.filter(isId) : [],
    kind: typeof raw.kind === 'string' ? raw.kind : 'inference',
    description: shortText(raw.description, 300),
    logo: typeof raw.logo === 'string' && LOGO_RE.test(raw.logo) ? raw.logo : null,
    color: typeof raw.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.color) ? raw.color : null,
    sortOrder: Number.isInteger(raw.sort_order) ? (raw.sort_order as number) : 1000,
    connections: connections
      .map(parseConnection)
      .filter((c): c is CatalogConnectionEntry => c !== null),
  };
}

function parseConnection(raw: unknown): CatalogConnectionEntry | null {
  if (!isRecord(raw) || !AUTH_TYPES.includes(raw.auth_type as AuthType)) return null;
  return {
    authType: raw.auth_type as AuthType,
    label: shortText(raw.label, 120),
    apiSurfaces: Array.isArray(raw.api_surfaces)
      ? raw.api_surfaces.filter((s): s is string => typeof s === 'string')
      : [],
    baseUrl: publicHttpsUrl(raw.base_url),
    keyPrefix: shortText(raw.key_prefix, 32),
    keyUrl: httpsUrl(raw.key_url),
    builtin: raw.builtin !== false,
    closed: raw.closed === true,
    note: shortText(raw.note, 300),
  };
}

function parseModel(raw: unknown): CatalogModelEntry | null {
  if (!isRecord(raw) || !isId(raw.provider) || !isId(raw.id)) return null;
  // Local models are whatever the user pulled; a catalog never lists them.
  if (!LISTED_AUTH_TYPES.includes(raw.auth_type as AuthType)) return null;
  if (!STATUSES.has(raw.status as string)) return null;
  const pricing = isRecord(raw.pricing) ? raw.pricing : {};
  return {
    provider: raw.provider,
    authType: raw.auth_type as AuthType,
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : raw.id,
    wireId: isId(raw.wire_id) ? raw.wire_id : null,
    status: raw.status as CatalogModelEntry['status'],
    contextWindow: positiveInt(raw.context_window),
    maxOutputTokens: positiveInt(raw.max_output_tokens),
    inputModalities: modalities(raw.input_modalities),
    outputModalities: modalities(raw.output_modalities),
    capabilities: Array.isArray(raw.capabilities)
      ? raw.capabilities.filter((c): c is string => typeof c === 'string')
      : [],
    inputPricePerToken: price(pricing.input),
    outputPricePerToken: price(pricing.output),
    firstSeenAt: isDate(raw.first_seen_at) ? raw.first_seen_at : null,
    params: Array.isArray(raw.params) ? raw.params : null,
  };
}

function shortText(raw: unknown, max: number): string | null {
  return typeof raw === 'string' && raw.trim() !== '' && raw.length <= max ? raw.trim() : null;
}

function httpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? raw : null;
  } catch {
    return null;
  }
}

/**
 * An https URL on a public host name, or null. A compatible provider's base
 * URL receives the user's key, so loopback, private and raw-IP hosts are
 * refused even when the catalog is signed.
 */
export function publicHttpsUrl(raw: unknown): string | null {
  const url = httpsUrl(raw);
  if (!url) return null;
  const host = new URL(url).hostname.toLowerCase();
  const local = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local');
  return local || isIP(host.replace(/^\[|\]$/g, '')) !== 0 || !host.includes('.') ? null : url;
}

function modalities(raw: unknown): readonly ModelModality[] | null {
  if (!Array.isArray(raw)) return null;
  const out = raw.filter((m): m is ModelModality => typeof m === 'string' && MODALITIES.has(m));
  return out.length > 0 ? [...new Set(out)] : null;
}

function positiveInt(raw: unknown): number | null {
  return Number.isInteger(raw) && (raw as number) > 0 ? (raw as number) : null;
}

function price(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

function isDate(raw: unknown): raw is string {
  return typeof raw === 'string' && !Number.isNaN(Date.parse(raw));
}

function isId(raw: unknown): raw is string {
  return typeof raw === 'string' && ID_RE.test(raw);
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}
