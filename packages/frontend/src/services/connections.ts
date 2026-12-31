import {
  AUTH_TYPES,
  normalizeProviderName,
  type AuthType,
  type ConnectionUsage,
} from 'manifest-shared';
import type { TenantProviderConfig } from './api/providers.js';
import {
  modelsFromCatalog,
  offeredProviderDefs,
  type OfferKind,
} from './provider-catalog-store.js';
import { getProvider } from './provider-utils.js';
import { PROVIDERS, type ProviderDef } from './providers.js';

/** One subscription, API key or local server of the account. */
export interface Connection {
  id: string;
  provider: string;
  /** The provider's name: "OpenAI". */
  name: string;
  /** What tells two connections of one provider apart: "Default", "Work". */
  label: string;
  authType: AuthType;
  /** The provider whose logo it wears: a local server is saved as a custom provider. */
  logoId: string;
  /** Described by the account itself: its address and its models are edited, not refreshed. */
  custom: boolean;
  active: boolean;
  modelCount: number;
  /** How many of its models the account uses. */
  activeModelCount: number;
  /** Models the provider added since the account chose. */
  newModelCount: number;
  modelsFetchedAt: string | null;
  updatedAt: string | null;
}

export const CONNECTION_GROUP_LABELS: Record<AuthType, string> = {
  subscription: 'Subscriptions',
  api_key: 'Pay per use',
  local: 'Local',
};

/** The order the dashboard lists them in. */
export const CONNECTION_GROUPS: readonly AuthType[] = ['subscription', 'api_key', 'local'];

function localServer(name: string): ProviderDef | undefined {
  const wanted = normalizeProviderName(name);
  return PROVIDERS.find((p) => p.defaultLocalPort && normalizeProviderName(p.name) === wanted);
}

/** Every connection of the account, by name; the ones that work first. */
export function listConnections(groups: readonly TenantProviderConfig[]): Connection[] {
  return groups
    .flatMap((group) => {
      const custom = group.provider.startsWith('custom:');
      const name = group.display_name ?? getProvider(group.provider)?.name ?? group.provider;
      const server = custom && group.auth_type === 'local' ? localServer(name) : undefined;
      return group.connections.map((connection) => ({
        id: connection.id,
        provider: group.provider,
        name,
        label: connection.label || 'Default',
        authType: group.auth_type,
        logoId: server?.id ?? group.provider,
        custom,
        active: connection.is_active,
        modelCount: connection.cached_model_count,
        activeModelCount: connection.active_model_count ?? connection.cached_model_count,
        newModelCount: connection.new_model_count ?? 0,
        modelsFetchedAt: connection.models_fetched_at,
        updatedAt: connection.updated_at ?? null,
      }));
    })
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        a.name.localeCompare(b.name) ||
        a.label.localeCompare(b.label),
    );
}

/** "OpenAI", or "OpenAI · Work" when the name alone would not tell which. */
export function connectionTitle(connection: Connection, all: readonly Connection[]): string {
  const alone =
    all.filter((other) => other.name === connection.name && other.authType === connection.authType)
      .length === 1;
  return alone && connection.label === 'Default'
    ? connection.name
    : `${connection.name} · ${connection.label}`;
}

export type ConnectionProblem = 'disconnected' | 'refused' | 'no_models';

/** What keeps a connection from working, or null when nothing does. */
export function connectionProblem(
  connection: Connection,
  usage: ConnectionUsage | undefined,
): ConnectionProblem | null {
  if (!connection.active) return 'disconnected';
  const refusedAt = usage?.last_refused_at;
  // A success since then, or a key replaced since then, settles it.
  const settledBy = (at: string | null) =>
    !!refusedAt && !!at && Date.parse(at) >= Date.parse(refusedAt);
  if (refusedAt && !settledBy(usage.last_success_at) && !settledBy(connection.updatedAt)) {
    return 'refused';
  }
  return connection.modelCount === 0 ? 'no_models' : null;
}

export function problemText(problem: ConnectionProblem, connection: Connection): string {
  if (problem === 'disconnected') return 'Disconnected. No request can use it.';
  if (problem === 'no_models') {
    // Manifest's catalog fills this list: there is nothing to refresh.
    return modelsFromCatalog(connection.provider, connection.authType)
      ? 'It has no model yet.'
      : 'It has no model. Refresh its list.';
  }
  return connection.authType === 'subscription'
    ? `${connection.name} refused the last request. Sign in again.`
    : `${connection.name} refused the key on the last request. Replace it.`;
}

/** The connections a search names, by provider or by label. */
export function findConnections(all: readonly Connection[], search: string): Connection[] {
  const text = search.trim().toLowerCase();
  if (!text) return [];
  return all.filter((connection) =>
    `${connection.name} ${connection.label}`.toLowerCase().includes(text),
  );
}

export interface ProviderChoice {
  provider: ProviderDef;
  authType: AuthType;
  /** How many the account already has. */
  connected: number;
}

const OFFER_KINDS: Record<AuthType, OfferKind> = {
  subscription: 'subscriptions',
  api_key: 'byok',
  local: 'local',
};

/**
 * The providers the account can connect, by the way they are paid. Manifest's
 * model catalog alone says which ones, and in which order; one closed to new
 * sign-ups stays listed only for an account that already has it.
 */
export function providerChoices(
  connections: readonly Connection[],
  showLocal: boolean,
): Map<AuthType, ProviderChoice[]> {
  const count = (id: string, authType: AuthType) =>
    connections.filter((c) => c.active && c.logoId === id && c.authType === authType).length;
  return new Map(
    CONNECTION_GROUPS.filter((type) => type !== 'local' || showLocal).map((authType) => [
      authType,
      offeredProviderDefs(OFFER_KINDS[authType], (id) => count(id, authType) > 0).map(
        (provider) => ({ provider, authType, connected: count(provider.id, authType) }),
      ),
    ]),
  );
}

/** The panel address of a provider's form: `api_key:openai`. */
export function readConnectTarget(id: string): { authType: AuthType; providerId: string } | null {
  const cut = id.indexOf(':');
  const authType = AUTH_TYPES.find((type) => type === id.slice(0, cut));
  const providerId = id.slice(cut + 1);
  return authType && providerId ? { authType, providerId } : null;
}

/** The panel address of a model to get: `api_key:openai:gpt-4o`. */
export function readGetTarget(
  id: string,
): { authType: AuthType; providerId: string; model: string } | null {
  const target = readConnectTarget(id);
  const cut = target?.providerId.indexOf(':') ?? -1;
  if (!target || cut < 1) return null;
  const model = target.providerId.slice(cut + 1);
  return { authType: target.authType, providerId: target.providerId.slice(0, cut), model };
}
