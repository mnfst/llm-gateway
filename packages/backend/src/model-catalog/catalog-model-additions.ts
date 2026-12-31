import { getSubscriptionCapabilities, type AuthType, type ModelCapability } from 'manifest-shared';
import { computeQualityScore } from '../database/quality-score.util';
import { DEFAULT_CONTEXT_WINDOW, type DiscoveredModel } from '../model-discovery/model-fetcher';
import { isListedSubscriptionModel, isRegionRestricted } from '../model-discovery/model-fallback';
import { catalogIds, listsByRegion } from './catalog-connection';
import type { CatalogModelEntry } from './model-catalog.types';

export interface ConnectionView {
  /** The provider id as the connection stores it. */
  provider: string;
  authType: AuthType;
  /** Ids the connection already lists (its discovered or curated models). */
  listedIds: readonly string[];
  /** When the provider last answered with that list. */
  listedAt?: string | Date | null;
  /** Ids the gateway knows this connection refuses. */
  blocked?: ReadonlySet<string>;
}

const CAPABILITY_MAP: Readonly<Record<string, ModelCapability>> = {
  tools: 'tools',
  vision: 'image',
  stream: 'stream',
};

/**
 * Catalog models a connection should offer that it does not list yet, so a
 * model a provider ships reaches users without a gateway release and without
 * anyone pressing "Refresh models".
 *
 * A pay-per-token provider answers with the list of this very key: what it
 * leaves out, the key cannot use. The catalog therefore only adds what it first
 * saw after that answer. A plan gives no such list, so the catalog completes it
 * the way the curated plan lists do.
 *
 * Nothing the connection already lists is removed: models only the user's
 * key can see (fine-tunes, custom profiles) stay, and a model the provider
 * shut down stays on the routes that use it, flagged by the deprecation
 * notes.
 *
 * Never added: anything on a local connection or one whose list depends on its
 * region, retired and deprecated models, ids the gateway blocks, models that
 * answer with anything but text, and plan models some region does not grant.
 */
export function catalogAdditions(
  entries: readonly CatalogModelEntry[],
  conn: ConnectionView,
): DiscoveredModel[] {
  if (conn.authType === 'local' || entries.length === 0) return [];
  if (listsByRegion(conn.provider, conn.authType)) return [];
  const listed = [...conn.listedIds];
  const out: DiscoveredModel[] = [];
  for (const entry of entries) {
    const ids = catalogIds(entry);
    const [id] = ids;
    if (!offerable(entry, id, conn)) continue;
    if (isListed(listed, ids, conn)) continue;
    listed.push(id);
    out.push(toDiscoveredModel(entry, id, conn));
  }
  return out;
}

/**
 * The whole list of a provider this gateway has no code for: every chat model
 * the catalog says it serves, deprecated ones included.
 */
export function catalogModelList(
  entries: readonly CatalogModelEntry[],
  provider: string,
  authType: AuthType,
): DiscoveredModel[] {
  return entries
    .filter((entry) => entry.status !== 'retired' && !isBatch(entry.id) && answersInText(entry))
    .map((entry) => {
      const conn = { provider, authType, listedIds: [] };
      const { fromCatalog: _, ...model } = toDiscoveredModel(entry, catalogIds(entry)[0], conn);
      // The gateway streams every compatible API.
      const capabilities = [...new Set([...(model.capabilities ?? []), 'stream' as const])];
      return { ...model, capabilities };
    });
}

/**
 * The catalog's name for each model a connection lists under its bare id.
 * Providers often give no name, plans almost never. A name the provider gave stays.
 */
export function withCatalogNames<T extends { id: string; displayName: string }>(
  models: readonly T[],
  entries: readonly CatalogModelEntry[],
): T[] {
  const names = new Map<string, string>();
  for (const entry of entries) {
    if (entry.name === entry.id) continue;
    for (const id of catalogIds(entry)) names.set(id.toLowerCase(), entry.name);
  }
  if (names.size === 0) return [...models];
  return models.map((m) => {
    const name = names.get(m.id.toLowerCase());
    const unnamed = !m.displayName?.trim() || m.displayName === m.id;
    return name && unnamed ? { ...m, displayName: name } : m;
  });
}

function offerable(entry: CatalogModelEntry, id: string, conn: ConnectionView): boolean {
  if (entry.status === 'retired' || entry.status === 'deprecated') return false;
  if (conn.blocked?.has(id) || conn.blocked?.has(entry.id)) return false;
  if (conn.authType === 'subscription' && isRegionRestricted(conn.provider, id)) return false;
  if (isBatch(id)) return false;
  return newerThanList(entry, conn) && answersInText(entry);
}

/** Batch variants answer through an asynchronous API only. */
function isBatch(id: string): boolean {
  return id.endsWith(':batch');
}

function newerThanList(entry: CatalogModelEntry, conn: ConnectionView): boolean {
  if (conn.authType === 'subscription' || conn.listedIds.length === 0) return true;
  if (!entry.firstSeenAt) return false;
  return Date.parse(entry.firstSeenAt) > new Date(conn.listedAt ?? 0).getTime();
}

/**
 * Same rule as subscription discovery: in prefix mode only a dated snapshot of
 * a listed id counts as listed (`claude-opus-5-20270101`), never a point
 * release (`claude-sonnet-4-6` next to `claude-sonnet-4`). Pay-per-token
 * connections list exact ids.
 */
function isListed(listed: readonly string[], ids: readonly string[], conn: ConnectionView) {
  return ids.some((candidate) =>
    conn.authType === 'subscription'
      ? isListedSubscriptionModel(listed, candidate, conn.provider)
      : listed.some((l) => l.toLowerCase() === candidate.toLowerCase()),
  );
}

/** False for a model that only takes, or also answers with, images or sound. */
function answersInText({ inputModalities, outputModalities }: CatalogModelEntry): boolean {
  if (inputModalities && !inputModalities.includes('text')) return false;
  return !outputModalities || outputModalities.every((m) => m === 'text');
}

function toDiscoveredModel(
  entry: CatalogModelEntry,
  id: string,
  conn: ConnectionView,
): DiscoveredModel {
  const subscription = conn.authType === 'subscription';
  const planWindow = subscription
    ? getSubscriptionCapabilities(conn.provider)?.maxContextWindow
    : undefined;
  const contextWindow = entry.contextWindow ?? planWindow ?? DEFAULT_CONTEXT_WINDOW;
  const capabilities = [
    ...new Set(entry.capabilities.map((c) => CAPABILITY_MAP[c]).filter(Boolean)),
  ];
  const model: DiscoveredModel = {
    id,
    displayName: entry.name,
    provider: conn.provider,
    authType: conn.authType,
    contextWindow,
    ...(entry.contextWindow
      ? { contextWindowSource: 'provider' as const }
      : subscription
        ? { contextWindowSource: 'subscription_config' as const }
        : {}),
    inputPricePerToken: subscription ? 0 : entry.inputPricePerToken,
    outputPricePerToken: subscription ? 0 : entry.outputPricePerToken,
    capabilityReasoning: entry.capabilities.includes('reasoning'),
    capabilityCode: entry.capabilities.includes('tools'),
    ...(capabilities.length > 0 ? { capabilities } : {}),
    ...(entry.inputModalities ? { inputModalities: entry.inputModalities } : {}),
    ...(entry.outputModalities ? { outputModalities: entry.outputModalities } : {}),
    qualityScore: 3,
    fromCatalog: true,
  };
  if (subscription) return model;
  return {
    ...model,
    qualityScore: computeQualityScore({
      model_name: id,
      input_price_per_token: model.inputPricePerToken,
      output_price_per_token: model.outputPricePerToken,
      capability_reasoning: model.capabilityReasoning,
      capability_code: model.capabilityCode,
      context_window: contextWindow,
    }),
  };
}
