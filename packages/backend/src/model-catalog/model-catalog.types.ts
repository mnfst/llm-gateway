import type { AuthType, ModelModality } from 'manifest-shared';

/**
 * The Manifest model catalog as the gateway reads it (schema version 1).
 *
 * The catalog says which models each provider offers on each way of
 * connecting (`auth_type`) and what is known about them. Manifest publishes
 * it; the gateway only reads it, and keeps working on its built-in lists when
 * it cannot.
 */
export interface CatalogModelEntry {
  provider: string;
  authType: AuthType;
  id: string;
  name: string;
  /** The id to send upstream, when the provider expects another spelling. */
  wireId: string | null;
  status: 'active' | 'deprecated' | 'retired';
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputModalities: readonly ModelModality[] | null;
  outputModalities: readonly ModelModality[] | null;
  capabilities: readonly string[];
  /** USD per token; null when the catalog has no price. */
  inputPricePerToken: number | null;
  outputPricePerToken: number | null;
  /** When the catalog first saw the model; null for models present from the start. */
  firstSeenAt: string | null;
  /** The request parameters it takes, not validated yet; null when the catalog does not say. */
  params: readonly unknown[] | null;
}

export interface CatalogConnectionEntry {
  authType: AuthType;
  label: string | null;
  apiSurfaces: readonly string[];
  /** Validated https URL on a public host; only used for compatible connections. */
  baseUrl: string | null;
  keyPrefix: string | null;
  keyUrl: string | null;
  /** The gateway has dedicated code for this connection. */
  builtin: boolean;
  /** Offered only to workspaces that already have it. */
  closed: boolean;
  note: string | null;
}

export interface CatalogProviderEntry {
  id: string;
  name: string;
  aliases: readonly string[];
  kind: string;
  description: string | null;
  /** A base64 `data:image/…` URI; the dashboard CSP allows data: images. */
  logo: string | null;
  color: string | null;
  sortOrder: number;
  connections: readonly CatalogConnectionEntry[];
}

export interface ModelCatalog {
  version: number;
  generatedAt: string;
  providers: ReadonlyMap<string, CatalogProviderEntry>;
  /** Models per `provider|auth_type`, provider id lowercased. */
  models: ReadonlyMap<string, readonly CatalogModelEntry[]>;
  modelCount: number;
}

export interface ModelCatalogStatus {
  enabled: boolean;
  url: string;
  loaded: boolean;
  version: number | null;
  generatedAt: string | null;
  fetchedAt: string | null;
  models: number;
  providers: number;
  lastError: string | null;
}
