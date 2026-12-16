import type { AuthType } from 'manifest-shared';
import { invalidateAll } from './cache.js';
import { BASE_URL, fetchJson, parseErrorMessage } from './core.js';

export interface OfferedConnection {
  authType: AuthType;
  label: string | null;
  note: string | null;
  closed: boolean;
  keyPrefix: string | null;
  keyUrl: string | null;
  /** `builtin`: the gateway's own setup flow. `compatible`: an API key against the catalog's URL. */
  connect: 'builtin' | 'compatible';
  apiSurface: 'openai-chat' | 'anthropic-messages' | null;
  /** The model list comes from Manifest's catalog: no refresh needed. */
  modelsFromCatalog: boolean;
}

export interface OfferedProvider {
  id: string;
  name: string;
  description: string | null;
  /** A base64 data: image URI, or null to use the bundled icon. */
  logo: string | null;
  color: string | null;
  sortOrder: number;
  connections: OfferedConnection[];
}

export interface ProviderCatalogResponse {
  source: 'catalog' | 'bundled';
  version: number;
  providers: OfferedProvider[];
}

/** The providers the dashboard offers, as decided by Manifest's model catalog. */
export function getProviderCatalog(): Promise<ProviderCatalogResponse> {
  return fetchJson<ProviderCatalogResponse>('/provider-catalog', undefined, { cache: false });
}

/** Connects a compatible provider (no dedicated setup) with an API key or plan token. */
export async function connectCatalogProvider(
  providerId: string,
  authType: AuthType,
  apiKey: string,
): Promise<{ id: string; name: string; provider: string }> {
  const response = await fetch(
    `${BASE_URL}/provider-catalog/${encodeURIComponent(providerId)}/connect`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authType, apiKey }),
    },
  );
  if (!response.ok) throw new Error(await parseErrorMessage(response));
  invalidateAll();
  return (await response.json()) as { id: string; name: string; provider: string };
}

export interface ModelCatalogStatus {
  enabled: boolean;
  loaded: boolean;
  version: number | null;
  fetchedAt: string | null;
  lastError: string | null;
}

export interface ModelCatalogRefresh extends ModelCatalogStatus {
  /** True when a newer catalog version was fetched and applied. */
  applied: boolean;
}

/**
 * Self-hosted only: check Manifest's catalog for a new version now instead of
 * at the next 15-minute poll. Every cached list is dropped when one applies.
 */
export async function refreshModelCatalog(): Promise<ModelCatalogRefresh> {
  const response = await fetch(`${BASE_URL}/model-catalog/refresh`, {
    method: 'POST',
    credentials: 'include',
  });
  if (!response.ok) throw new Error(await parseErrorMessage(response));
  const result = (await response.json()) as ModelCatalogRefresh;
  if (result.applied) invalidateAll();
  return result;
}
