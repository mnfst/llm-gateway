import { getSubscriptionCapabilities, type AuthType, type ModelCapability } from 'manifest-shared';
import { computeQualityScore } from '../database/quality-score.util';
import { DEFAULT_CONTEXT_WINDOW, type DiscoveredModel } from '../model-discovery/model-fetcher';
import { isListedSubscriptionModel, isRegionRestricted } from '../model-discovery/model-fallback';
import type { CatalogModelEntry } from './model-catalog.types';

export interface ConnectionView {
  /** The provider id as the connection stores it. */
  provider: string;
  authType: AuthType;
  /** Ids the connection already lists (its discovered or curated models). */
  listedIds: readonly string[];
  /** Ids the gateway knows this connection refuses. */
  blocked?: ReadonlySet<string>;
}

const CAPABILITY_MAP: Readonly<Record<string, ModelCapability>> = {
  tools: 'tools',
  vision: 'image',
  stream: 'stream',
};

/**
 * Catalog models a connection should offer that it does not list yet. The
 * catalog is the model list for every connection it covers, so a model a
 * provider ships reaches users without a gateway release and without anyone
 * pressing "Refresh models", for subscriptions and pay-per-token alike.
 *
 * Nothing the connection already lists is removed: models only the user's
 * key can see (fine-tunes, custom profiles) stay, and a model the provider
 * shut down stays on the routes that use it, flagged by the deprecation
 * notes. A catalog model the user's key cannot use fails at
 * request time and goes to the fallback chain.
 *
 * Local connections get nothing: the catalog cannot see the user's machine.
 *
 * Never added: retired and deprecated models, ids the gateway blocks, models
 * that cannot hold a text conversation, and plan models some region does not
 * grant (the region is not known here; discovery lists them when it applies).
 */
export function catalogAdditions(
  entries: readonly CatalogModelEntry[],
  conn: ConnectionView,
): DiscoveredModel[] {
  if (conn.authType === 'local' || entries.length === 0) return [];
  const listed = [...conn.listedIds];
  const out: DiscoveredModel[] = [];
  for (const entry of entries) {
    const id = entry.wireId ?? entry.id;
    if (!offerable(entry, id, conn)) continue;
    if (isListed(listed, [id, entry.id], conn)) continue;
    listed.push(id);
    out.push(toDiscoveredModel(entry, id, conn));
  }
  return out;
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
  for (const { id, wireId, name } of entries) {
    if (name === id) continue;
    names.set(id.toLowerCase(), name);
    if (wireId) names.set(wireId.toLowerCase(), name);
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
  return carriesText(entry);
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

function carriesText(entry: CatalogModelEntry): boolean {
  const ok = (m: readonly string[] | null) => m === null || m.includes('text');
  return ok(entry.inputModalities) && ok(entry.outputModalities);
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
