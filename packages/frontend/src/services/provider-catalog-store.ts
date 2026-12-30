import { createSignal } from 'solid-js';
import type { AuthType } from 'manifest-shared';
import { onInvalidateAll } from './api/cache.js';
import {
  getProviderCatalog,
  type OfferedConnection,
  type OfferedProvider,
  type ProviderCatalogResponse,
} from './api/provider-catalog.js';
import { getCustomProviders, type CustomProviderData } from './api/routing.js';
import { customProviderId, knownCustomProvider } from './custom-provider-index.js';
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
  lookedUp.clear();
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

/** The saved connection of a provider that connects through the catalog, if any. */
export function savedCatalogProvider(
  providerId: string,
  customProviders: readonly CustomProviderData[],
): CustomProviderData | undefined {
  return customProviders.find((cp) => cp.catalog_provider_id === providerId);
}

/** The catalog entry a `custom:<id>` provider was connected from, while the catalog offers it. */
export function linkedCatalogProvider(ref: string | null | undefined): OfferedProvider | undefined {
  const id = knownCustomProvider(ref)?.catalog_provider_id;
  return id ? catalog()?.providers.find((p) => p.id === id) : undefined;
}

/** Custom provider ids already looked up, so a deleted one is not asked for on every row. */
const lookedUp = new Set<string>();

/** Reads what is needed to name and draw a `custom:<id>` provider. Never rejects. */
export async function loadLinkedCatalogProvider(ref: string | null | undefined): Promise<void> {
  const id = customProviderId(ref);
  if (!id) return;
  if (!knownCustomProvider(ref) && !lookedUp.has(id)) {
    lookedUp.add(id);
    try {
      await getCustomProviders('');
    } catch {
      lookedUp.delete(id);
    }
  }
  if (knownCustomProvider(ref)?.catalog_provider_id) await loadProviderCatalog();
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
    ...(provider.logo ? { catalogLogo: provider.logo } : {}),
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
  return {
    id: provider.id,
    catalogCompatible: true,
    color: provider.color ?? '#6b7280',
    initial: provider.name.charAt(0).toUpperCase(),
    subtitle: provider.description ?? '',
    models: [],
    keyPrefix: conn.keyPrefix ?? '',
    minKeyLength: 8,
    keyPlaceholder: conn.keyPrefix ? `${conn.keyPrefix}...` : 'Paste your API key',
    ...overlay,
  };
}
