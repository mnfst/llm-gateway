import type { AuthType } from './auth-types';
import {
  inferProviderFromModel,
  resolveProviderMetadataIdentity,
  resolveProviderToken,
} from './provider-inference';
import type { ModelModality } from './provider-params-spec';
import { SHARED_PROVIDER_BY_ID } from './providers';

/**
 * What the store can hold. Only models exist today. Another kind adds its id
 * here, an item type extending `StoreItemBase` that joins the `StoreItem`
 * union, and its view in the dashboard (`STORE_KIND_LINKS`, `STORE_PRODUCTS`),
 * which the type checker then asks for.
 */
export const STORE_ITEM_KINDS = ['model'] as const;

export type StoreItemKind = (typeof STORE_ITEM_KINDS)[number];

/** What every way to get an item says, whatever its kind. */
export interface StoreOfferBase {
  provider: string;
  provider_name: string;
  auth_type: AuthType;
  /** The account's connections that serve it. Empty: the provider has to be connected first. */
  connections: StoreOfferConnection[];
}

export interface StoreItemBase {
  kind: StoreItemKind;
  /** Stable id, also the end of the product page's URL. */
  id: string;
  name: string;
  /** Who makes it, which is not always who serves it. */
  maker: string;
  maker_name: string;
  /** Whether the account uses it through at least one connection. */
  active: boolean;
  /** What it can do, as ids its kind names. */
  features: readonly string[];
  /** Every way to get it. */
  offers: readonly StoreOfferBase[];
}

export const MODEL_FEATURES = ['reasoning', 'tools', 'vision', 'audio', 'video'] as const;

/** What a model can return, in the order the filters show them. */
export const MODEL_OUTPUTS = [
  'text',
  'image',
  'audio',
  'video',
] as const satisfies readonly ModelModality[];

export type ModelFeature = (typeof MODEL_FEATURES)[number];

/** Providers that sell a plan and no price per token, so they have no API key offer. */
export const SUBSCRIPTION_ONLY_PROVIDERS: ReadonlySet<string> = new Set([
  'byteplus',
  'cline-pass',
  'copilot',
  'commandcode',
  'kiro',
  'nous',
  'ollama-cloud',
  'opencode-go',
]);

/** One connection of the account that can serve the model. */
export interface StoreOfferConnection {
  id: string;
  label: string;
  active: boolean;
}

/** One way to get a model: a provider, and how it is paid. */
export interface StoreOffer extends StoreOfferBase {
  /** The id this provider knows the model by. */
  model: string;
  /** What a request writes in `model` to be served this way. Null until the provider is connected. */
  request_model: string | null;
  /** Dollars per million tokens. Null when unknown, and for a flat-rate plan. */
  input_price: number | null;
  output_price: number | null;
  context_window: number | null;
}

export interface ModelItem extends StoreItemBase {
  kind: 'model';
  context_window: number | null;
  /** Null when no source says what the model accepts or returns. */
  input_modalities: ModelModality[] | null;
  output_modalities: ModelModality[] | null;
  features: ModelFeature[];
  offers: StoreOffer[];
}

/** What one connection did with one model. A null connection is one that is gone. */
export interface ModelConnectionUsage {
  connection_id: string | null;
  provider: string;
  auth_type: AuthType;
  attempts: number;
  succeeded: number;
  tokens: number;
  /**
   * Dollars spent through an API key, null when no price is known. Always null
   * for a subscription or a local model, which are paid otherwise: their tokens
   * tell the usage, and never add up with dollars.
   */
  cost_usd: number | null;
  last_used_at: string;
}

export interface ModelUsage {
  /** Id of the model in the store. */
  id: string;
  usage: ModelConnectionUsage[];
}

/** What one connection did over the usage window, whatever the model. */
export interface ConnectionUsage {
  connection_id: string;
  auth_type: AuthType;
  attempts: number;
  succeeded: number;
  tokens: number;
  /** Same rule as `ModelConnectionUsage`: null when no price is known, or when the connection is not paid per token. */
  cost_usd: number | null;
  last_used_at: string;
  last_success_at: string | null;
  /** Last time the provider refused the credential (401 or 403). */
  last_refused_at: string | null;
}

export interface StoreUsage {
  models: ModelUsage[];
  connections: ConnectionUsage[];
}

export type StoreItem = ModelItem;

/** One way to get a model, as anyone can read it: nothing about an account. */
export type PublicStoreOffer = Omit<StoreOffer, 'request_model' | 'connections'>;

/** A model of the public catalogue: what the site and a visitor without an account read. */
export type PublicModelItem = Omit<ModelItem, 'active' | 'offers'> & {
  offers: PublicStoreOffer[];
};

/** Keeps the published facts of a model and drops everything an account adds to it. */
export function toPublicModel(item: ModelItem): PublicModelItem {
  return {
    kind: item.kind,
    id: item.id,
    name: item.name,
    maker: item.maker,
    maker_name: item.maker_name,
    context_window: item.context_window,
    input_modalities: item.input_modalities,
    output_modalities: item.output_modalities,
    features: item.features,
    offers: item.offers.map((offer) => ({
      provider: offer.provider,
      provider_name: offer.provider_name,
      auth_type: offer.auth_type,
      model: offer.model,
      input_price: offer.input_price,
      output_price: offer.output_price,
      context_window: offer.context_window,
    })),
  };
}

/** The dashboard address that opens a model's page, through sign-up or sign-in first. */
export function getModelPath(id: string): string {
  return `/get/model/${id}`;
}

/** Routing variants of one same model, not models of their own. */
const VARIANT_SUFFIX = /:(free|nitro|floor|exacto|extended)$/;

/** Names whose maker the shared inference table does not know. */
const MAKER_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/^(meta-)?llama-?\d/, 'meta'],
  [/^gpt-oss/, 'openai'],
  [/^(magistral|devstral|ministral|voxtral)/, 'mistral'],
  [/^qwen/, 'qwen'],
];

/** Makers known under several names across catalogs. */
const MAKER_ALIASES: Readonly<Record<string, string>> = {
  coherelabs: 'cohere',
  liquidai: 'liquid',
  'meta-llama': 'meta',
  'meta-models': 'meta',
  primeintellect: 'prime-intellect',
  'stepfun-ai': 'stepfun',
};

/** `us.amazon.nova-pro-v1:0` on Bedrock: region, maker, model. */
const BEDROCK_ID = /^(?:(?:us|eu|apac|global|au|ca|jp|in)\.)?([a-z][\w-]*)\.(.+)$/;

/** Hosts and gateways: a model they serve is never theirs because of a name prefix. */
const NOT_MAKERS = new Set(['openrouter', 'ollama', 'custom', 'copilot', 'kiro']);

function inferMaker(name: string): string | undefined {
  const known = MAKER_PATTERNS.find(([pattern]) => pattern.test(name));
  if (known) return known[1];
  const inferred = inferProviderFromModel(name);
  return inferred && !NOT_MAKERS.has(inferred) ? inferred : undefined;
}

/**
 * The name without what a host adds to it: Vertex's `@default`, `@20251101` and
 * `-maas`, Bedrock's listing version (`-v1:0`, `-1:0`, `-v1`), and Fireworks'
 * `5p4` for 5.4. Llama is also written with and without a dash.
 */
function plainName(name: string, provider: string): string {
  let plain = name.replace(/@default$|-maas$/, '').replace('@', '-');
  if (provider === 'bedrock') plain = plain.replace(/-v?\d+:\d+$|-v\d+$/, '');
  if (provider === 'fireworks') plain = plain.replace(/(\d)p(\d)/g, '$1.$2');
  return plain.replace(/^llama(\d)/, 'llama-$1');
}

export interface ModelIdentity {
  maker: string;
  slug: string;
}

/**
 * The maker and the name of a model, whoever serves it, so that
 * `anthropic/claude-opus-4.6` on OpenRouter and `claude-opus-4-6` at Anthropic
 * are one model. Display only: a route always keeps the provider's own id.
 *
 * Two names that differ by more than punctuation stay two models. Showing one
 * model twice is a smaller mistake than merging two.
 */
export function resolveModelIdentity(provider: string, modelId: string): ModelIdentity {
  const ownId = provider.startsWith('custom:') ? modelId.replace(/^custom:[^/]+\//, '') : modelId;
  const metadata = resolveProviderMetadataIdentity(provider, ownId);
  const host = metadata.provider?.toLowerCase();
  const bedrock = host === 'bedrock' && BEDROCK_ID.exec(metadata.model.toLowerCase());
  const path = bedrock ? `${bedrock[1]}/${bedrock[2]}` : metadata.model.toLowerCase();
  const segments = path.replace(VARIANT_SUFFIX, '').split('/');
  const name = plainName(segments[segments.length - 1], provider);
  const vendor = segments.length === 2 ? segments[0].replace(/^[~@]/, '') : undefined;
  const maker =
    inferMaker(name) ??
    (vendor ? (resolveProviderToken(vendor) ?? vendor) : undefined) ??
    host ??
    provider.toLowerCase();
  return { maker: MAKER_ALIASES[maker] ?? maker, slug: name.replace(/[.:]/g, '-') };
}

export function modelItemId({ maker, slug }: ModelIdentity): string {
  return `${maker}/${slug}`;
}

/** Readable name of a maker: the provider's when it is one, else its id in title case. */
export function makerDisplayName(maker: string): string {
  const provider = SHARED_PROVIDER_BY_ID.get(maker);
  if (provider) return provider.displayName;
  return maker
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}
