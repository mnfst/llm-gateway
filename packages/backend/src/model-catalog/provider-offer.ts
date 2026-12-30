import { SUBSCRIPTION_PROVIDER_CONFIGS, type AuthType } from 'manifest-shared';
import { PROVIDER_BY_ID, PROVIDER_BY_ID_OR_ALIAS } from '../common/constants/providers';
import type { CompatibleEndpoint } from '../common/utils/compatible-endpoint';
import { isProviderAvailableForDeployment } from '../common/utils/provider-availability';
import { listsByRegion } from './catalog-connection';
import type { CatalogConnectionEntry, CatalogProviderEntry } from './model-catalog.types';

export const COMPATIBLE_SURFACES = ['openai-chat', 'anthropic-messages'] as const;
export type CompatibleSurface = (typeof COMPATIBLE_SURFACES)[number];

/** How the gateway connects an offered connection. */
export type ConnectKind = 'builtin' | 'compatible';

export interface OfferedConnection {
  authType: AuthType;
  label: string | null;
  note: string | null;
  closed: boolean;
  keyPrefix: string | null;
  keyUrl: string | null;
  connect: ConnectKind;
  /** For a compatible connection: the API it speaks. */
  apiSurface: CompatibleSurface | null;
  /** Its model list comes from the catalog, so the dashboard offers no refresh. */
  modelsFromCatalog: boolean;
}

export interface OfferedProvider {
  id: string;
  name: string;
  description: string | null;
  logo: string | null;
  color: string | null;
  sortOrder: number;
  connections: OfferedConnection[];
}

/**
 * The providers the dashboard offers, decided by the catalog alone.
 *
 * Gateway code never adds a provider: one the catalog does not list (or
 * hides) is not offered, even if the gateway can connect it. Gateway code
 * only decides how a listed connection connects: through the gateway's own
 * code when it has some (`builtin`), else with an API key through a compatible
 * API when the catalog gives an OpenAI- or Anthropic-compatible base URL and
 * its models. A connection neither way can serve is dropped, and so is a provider left with
 * none.
 */
export function offeredProviders(
  providers: readonly CatalogProviderEntry[],
  hasCatalogModels: (providerId: string, authType: AuthType) => boolean,
): OfferedProvider[] {
  const out: OfferedProvider[] = [];
  for (const p of providers) {
    const connections = p.connections
      .map((c) => offerConnection(p.id, c, hasCatalogModels))
      .filter((c): c is OfferedConnection => c !== null);
    if (connections.length === 0) continue;
    out.push({
      id: p.id,
      name: p.name,
      description: p.description,
      logo: p.logo,
      color: p.color,
      sortOrder: p.sortOrder,
      connections,
    });
  }
  return out.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

function offerConnection(
  providerId: string,
  c: CatalogConnectionEntry,
  hasCatalogModels: (providerId: string, authType: AuthType) => boolean,
): OfferedConnection | null {
  // Without the catalog's models, a compatible connection would list nothing.
  const surface = hasCatalogModels(providerId, c.authType)
    ? compatibleSurface(providerId, c)
    : null;
  const connect: ConnectKind | null = gatewayConnects(providerId, c.authType)
    ? 'builtin'
    : surface
      ? 'compatible'
      : null;
  if (!connect) return null;
  return {
    authType: c.authType,
    label: c.label,
    note: c.note,
    closed: c.closed,
    keyPrefix: c.keyPrefix,
    keyUrl: c.keyUrl,
    connect,
    apiSurface: connect === 'compatible' ? surface : null,
    modelsFromCatalog:
      c.authType !== 'local' &&
      !listsByRegion(providerId, c.authType) &&
      hasCatalogModels(providerId, c.authType),
  };
}

/** Whether this gateway has code to connect `providerId` this way. */
export function gatewayConnects(providerId: string, authType: AuthType): boolean {
  const entry = PROVIDER_BY_ID.get(providerId);
  if (!entry || !isProviderAvailableForDeployment(providerId)) return false;
  if (authType === 'subscription') return providerId in SUBSCRIPTION_PROVIDER_CONFIGS;
  const local = entry.localOnly || entry.tileOnly === true;
  return authType === 'local' ? local : !local;
}

/** The endpoint of a provider this gateway has no code for; null when it cannot be reached. */
export function compatibleEndpointOf(provider: CatalogProviderEntry): CompatibleEndpoint | null {
  for (const c of provider.connections) {
    const surface = compatibleSurface(provider.id, c);
    if (!surface) continue;
    return {
      kind: surface === 'anthropic-messages' ? 'anthropic' : 'openai',
      baseUrl: c.baseUrl!,
    };
  }
  return null;
}

/** The API a pay-per-token connection without gateway code can be reached through. */
function compatibleSurface(
  providerId: string,
  c: CatalogConnectionEntry,
): CompatibleSurface | null {
  if (PROVIDER_BY_ID_OR_ALIAS.has(providerId)) return null;
  if (c.builtin || !c.baseUrl || c.authType !== 'api_key') return null;
  return COMPATIBLE_SURFACES.find((s) => c.apiSurfaces.includes(s)) ?? null;
}
