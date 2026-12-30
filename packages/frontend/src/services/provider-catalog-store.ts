import { createSignal } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import { onInvalidateAll } from './api/cache.js';
import {
  getProviderCatalog,
  type OfferedConnection,
  type OfferedProvider,
  type ProviderCatalogResponse,
} from './api/provider-catalog.js';
import { PROVIDERS, type ProviderDef } from './providers.js';

/**
 * The providers the dashboard offers, read from Manifest's model catalog
 * through the backend (`GET /api/v1/provider-catalog`), fetched once and
 * shared by every grid and picker.
 *
 * The catalog alone decides which providers appear: one it does not list is
 * never offered, even though the dashboard still has setup code for it.
 * The code (`PROVIDERS`) only supplies the connect flow of built-in ones.
 */

export type OfferKind = 'subscriptions' | 'byok' | 'local';

const [catalog, setCatalog] = createSignal<ProviderCatalogResponse | null>(null);
const [failed, setFailed] = createSignal(false);
let inflight: Promise<void> | null = null;
/** Set when the API cache is dropped: the next load refetches, the current list stays on screen. */
let stale = false;
onInvalidateAll(() => {
  stale = true;
});

export const providerCatalog = catalog;
export const providerCatalogFailed = failed;

/** Test hook: forget the loaded catalog so the next load fetches again. */
export function resetProviderCatalog(): void {
  setCatalog(null);
  setFailed(false);
  inflight = null;
  stale = false;
}

/** Loads the offered providers once; later calls reuse the result unless `force`. */
export function loadProviderCatalog(force = false): Promise<void> {
  if (catalog() && !force && !stale) return Promise.resolve();
  stale = false;
  if (!inflight) {
    inflight = getProviderCatalog()
      .then((res) => {
        if (!Array.isArray(res?.providers)) throw new Error('Unexpected provider catalog');
        setCatalog(res);
        setFailed(false);
      })
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

const KIND_AUTH: Record<OfferKind, AuthType> = {
  subscriptions: 'subscription',
  byok: 'api_key',
  local: 'local',
};

/**
 * Provider definitions for one grid, in catalog order. A closed connection
 * (no new sign-ups) stays listed only where the workspace already has it.
 */
export function offeredProviderDefs(
  kind: OfferKind,
  hasConnection: (providerId: string) => boolean,
): ProviderDef[] {
  const authType = KIND_AUTH[kind];
  const out: ProviderDef[] = [];
  for (const provider of catalog()?.providers ?? []) {
    const conn = provider.connections.find((c) => c.authType === authType);
    if (!conn || (conn.closed && !hasConnection(provider.id))) continue;
    const def = toProviderDef(provider, conn);
    if (def) out.push(def);
  }
  return out;
}

/**
 * A provider the catalog offers and this dashboard has no code for, by id or by
 * name. Reactive: undefined until the catalog is loaded (App loads it).
 */
export function catalogOnlyProvider(idOrName: string): ProviderDef | undefined {
  const key = idOrName.toLowerCase();
  const provider = catalog()?.providers.find((p) => p.id === key || p.name.toLowerCase() === key);
  const conn = provider?.connections.find((c) => c.connect === 'compatible');
  return provider && conn ? (toProviderDef(provider, conn) ?? undefined) : undefined;
}

/** A provider's logo in the catalog. Reactive. */
export function catalogLogo(providerId: string): string | null {
  return catalog()?.providers.find((p) => p.id === providerId)?.logo ?? null;
}

/**
 * What is needed to manage a saved connection whose provider the catalog no
 * longer lists (or while the catalog cannot be reached).
 */
export function unlistedProviderDef(id: string): ProviderDef {
  return {
    id,
    name: id,
    color: '#6b7280',
    initial: id.charAt(0).toUpperCase(),
    subtitle: '',
    models: [],
    keyPrefix: '',
    minKeyLength: 8,
    keyPlaceholder: 'Paste your API key',
  };
}

/** The catalog's view of one connection, when the provider is offered. */
export function offeredConnection(
  providerId: string,
  authType: AuthType,
): OfferedConnection | undefined {
  return catalog()
    ?.providers.find((p) => p.id === providerId)
    ?.connections.find((c) => c.authType === authType);
}

/** True when this connection's model list comes from the catalog, so no refresh is offered. */
export function modelsFromCatalog(providerId: string, authType: AuthType): boolean {
  return offeredConnection(providerId, authType)?.modelsFromCatalog === true;
}

function toProviderDef(provider: OfferedProvider, conn: OfferedConnection): ProviderDef | null {
  const overlay = {
    name: provider.name,
    ...(provider.description ? { subtitle: provider.description } : {}),
    ...(conn.keyUrl ? { catalogKeyUrl: conn.keyUrl } : {}),
  };
  if (conn.connect === 'builtin') {
    const base = PROVIDERS.find((p) => p.id === provider.id);
    if (!base) return null;
    const closedNote = conn.closed
      ? (conn.note ?? base.subscriptionClosedNote ?? 'No longer open to new connections.')
      : undefined;
    return { ...base, ...overlay, subscriptionClosedNote: closedNote };
  }
  // The catalog's prefix is only a hint: a provider may have several key formats.
  return {
    ...unlistedProviderDef(provider.id),
    ...(provider.color ? { color: provider.color } : {}),
    ...(conn.keyPrefix ? { keyPlaceholder: `${conn.keyPrefix}...` } : {}),
    initial: provider.name.charAt(0).toUpperCase(),
    ...overlay,
  };
}
