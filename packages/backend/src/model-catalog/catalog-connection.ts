import type { AuthType } from 'manifest-shared';
import type { CatalogModelEntry } from './model-catalog.types';

/** Providers whose models the gateway lists as `<provider>/<model>`. */
const PREFIXED_PROVIDERS: ReadonlySet<string> = new Set([
  'cline-pass',
  'commandcode',
  'copilot',
  'infron',
  'kiro',
  'opencode-go',
  'opencode-zen',
]);

/**
 * Pay-per-token providers that offer other models, under other ids, in each
 * region. Only the provider can say what a connection's region has.
 */
const REGIONAL_PROVIDERS: ReadonlySet<string> = new Set(['alibaba', 'bedrock', 'qwen']);

/** True when the catalog cannot speak for this connection's model list. */
export function listsByRegion(provider: string, authType: AuthType): boolean {
  return authType === 'api_key' && REGIONAL_PROVIDERS.has(provider.toLowerCase());
}

/** The ids this gateway knows a catalog model by; the one it sends upstream comes first. */
export function catalogIds(entry: CatalogModelEntry): [string, ...string[]] {
  const id = gatewayId(entry.provider, entry.id);
  return entry.wireId ? [gatewayId(entry.provider, entry.wireId), id] : [id];
}

/**
 * True when the catalog says the provider still serves `model` on this
 * connection, deprecated or not.
 */
export function stillServed(
  entries: readonly CatalogModelEntry[],
  provider: string,
  authType: AuthType,
  model: string,
): boolean {
  if (listsByRegion(provider, authType)) return false;
  const wanted = model.toLowerCase();
  return entries.some(
    (entry) =>
      entry.status !== 'retired' && catalogIds(entry).some((id) => id.toLowerCase() === wanted),
  );
}

/**
 * True when the catalog says a plan shut `model` down. Only plans are judged:
 * a pay-per-token provider answers with the models each key can use.
 */
export function retiredFromPlan(
  entries: readonly CatalogModelEntry[],
  authType: AuthType,
  model: string,
): boolean {
  if (authType !== 'subscription') return false;
  const wanted = model.toLowerCase();
  const matches = entries.filter((e) => catalogIds(e).some((id) => id.toLowerCase() === wanted));
  return matches.length > 0 && matches.every((e) => e.status === 'retired');
}

function gatewayId(provider: string, id: string): string {
  const lower = provider.toLowerCase();
  const prefix = `${lower}/`;
  return PREFIXED_PROVIDERS.has(lower) && !id.toLowerCase().startsWith(prefix)
    ? `${prefix}${id}`
    : id;
}
