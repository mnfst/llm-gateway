import {
  MODEL_MODALITIES,
  normalizeProviderParamProviderId,
  type ModelModality,
  type ProviderModelParamSpec,
  type ProviderParamSpecCatalog,
} from 'manifest-shared';

/**
 * The listing fields a modelparams.dev entry may carry beside its params: the
 * wire id the host expects, the lifecycle status, the context window and the
 * modalities. Everything is optional; a malformed value is dropped rather than
 * failing the whole entry, because these fields only enrich model lists.
 */
type ListingFields = Pick<
  ProviderModelParamSpec,
  'wireId' | 'status' | 'contextWindow' | 'inputModalities' | 'outputModalities'
>;

const LIFECYCLE_STATUSES = new Set(['active', 'deprecated', 'retired']);

export function parseModelListingFields(raw: Record<string, unknown>): ListingFields {
  const out: ListingFields = {};
  if (typeof raw.wireId === 'string' && /^\S+$/.test(raw.wireId)) out.wireId = raw.wireId;
  // An unknown lifecycle value fails closed: treated as retired, so the entry
  // is never offered as a model, while its params still resolve.
  if (raw.status !== undefined) {
    out.status = LIFECYCLE_STATUSES.has(raw.status as string)
      ? (raw.status as ListingFields['status'])
      : 'retired';
  }
  if (typeof raw.contextWindow === 'number' && Number.isInteger(raw.contextWindow)) {
    if (raw.contextWindow > 0) out.contextWindow = raw.contextWindow;
  }
  const modalities = raw.modalities as { input?: unknown; output?: unknown } | undefined;
  if (modalities && typeof modalities === 'object') {
    const input = parseModalities(modalities.input);
    const output = parseModalities(modalities.output);
    if (input) out.inputModalities = input;
    if (output) out.outputModalities = output;
  }
  return out;
}

/** Keeps the modalities the gateway models (no `pdf`); null when none remain. */
function parseModalities(raw: unknown): readonly ModelModality[] | null {
  if (!Array.isArray(raw)) return null;
  const known = new Set<string>(MODEL_MODALITIES);
  const out = [...new Set(raw.filter((v): v is ModelModality => known.has(v as string)))];
  return out.length > 0 ? out : null;
}

/** A subscription model the modelparams.dev catalog lists for one provider. */
export interface SubscriptionCatalogModel {
  /** The id to send upstream: the entry's `wireId`, else its `model`. */
  id: string;
  contextWindow?: number;
  inputModalities?: readonly ModelModality[];
  outputModalities?: readonly ModelModality[];
}

/**
 * The subscription models modelparams.dev lists for a provider, so a new plan
 * model reaches users without a gateway release. Only entries a user should be
 * offered are kept: retired and deprecated ones are skipped (an old entry may
 * also predate its `wireId`), and so are templated wire ids (`{scope}`), which
 * need a routing geography the subscription path does not have.
 */
export function listSubscriptionCatalogModels(
  catalog: ProviderParamSpecCatalog,
  providerId: string,
): SubscriptionCatalogModel[] {
  const provider = normalizeProviderParamProviderId(providerId);
  const seen = new Set<string>();
  const out: SubscriptionCatalogModel[] = [];
  for (const entry of catalog) {
    if (entry.authType !== 'subscription') continue;
    if (normalizeProviderParamProviderId(entry.provider) !== provider) continue;
    if (entry.status === 'retired' || entry.status === 'deprecated') continue;
    const id = entry.wireId ?? entry.model;
    if (id.includes('{') || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    out.push({
      id,
      ...(entry.contextWindow ? { contextWindow: entry.contextWindow } : {}),
      ...(entry.inputModalities ? { inputModalities: entry.inputModalities } : {}),
      ...(entry.outputModalities ? { outputModalities: entry.outputModalities } : {}),
    });
  }
  return out;
}
