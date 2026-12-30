import { SHARED_PROVIDER_BY_ID_OR_ALIAS, TIER_LABELS } from 'manifest-shared';
import type { RoutedModelDeprecation } from './api/model-deprecations.js';
import { keyLegacyRoutingPath, keyRoutingPath } from './key-paths.js';
import { daysPhrase, formatShortDay } from './model-deprecation-copy.js';
import { SPECIFICITY_STAGES } from './providers.js';

/** One line of the notification bell about a model a key still routes to. */
export interface DeprecationNotification {
  /** Read-state key: key, provider, model and level, so a new level reads as new. */
  key: string;
  /** Where the model is changed: the key's Routing tab, or its former page for a retired tier. */
  href: string;
  model: string;
  /** What follows the model name, starting with a space. */
  text: string;
}

const KEY_PREFIX = 'deprecation';

/** Registry id of the provider, so `google` and `gemini` routes share one line. */
function providerKey(provider: string): string {
  const lower = provider.trim().toLowerCase();
  return SHARED_PROVIDER_BY_ID_OR_ALIAS.get(lower)?.id ?? lower;
}

function notificationKey(entry: RoutedModelDeprecation): string {
  return [KEY_PREFIX, entry.agent, providerKey(entry.provider), entry.model, entry.level].join('|');
}

/** "Standard tier", "Coding task tier" or "Premium custom tier". */
function placeLabel(entry: RoutedModelDeprecation): string {
  if (entry.where === 'header') return `${entry.where_name} custom tier`;
  if (entry.where === 'specificity') {
    const stage = SPECIFICITY_STAGES.find((s) => s.id === entry.where_name);
    return `${stage?.label ?? entry.where_name} task tier`;
  }
  const label = (TIER_LABELS as Record<string, string | undefined>)[entry.where_name];
  return `${label ?? entry.where_name} tier`;
}

function statusPhrase(entry: RoutedModelDeprecation): string {
  if (entry.level === 'retired') {
    return entry.shutdown_on
      ? `was retired on ${formatShortDay(entry.shutdown_on)}`
      : 'was retired';
  }
  return entry.days_until_shutdown === null
    ? 'retires soon'
    : `retires ${daysPhrase(entry.days_until_shutdown)}`;
}

function usagePhrase(entry: RoutedModelDeprecation, otherPlaces: number): string {
  const role = entry.role === 'primary' ? 'the primary model' : 'a fallback';
  const where = `${entry.agent_display_name}'s ${placeLabel(entry)}`;
  if (otherPlaces === 0) return `It is ${role} of ${where}.`;
  const more = otherPlaces === 1 ? '1 more place' : `${otherPlaces} more places`;
  return `It is ${role} of ${where}, and is used in ${more}.`;
}

/**
 * Where the model of an entry is changed. The default route and the custom
 * tiers are on the Routing tab; the complexity and task tiers, which are being
 * retired, are only on the former Routing page.
 */
function placeHref(entry: RoutedModelDeprecation): string {
  const retiredPlace =
    entry.where === 'specificity' || (entry.where === 'tier' && entry.where_name !== 'default');
  return retiredPlace ? keyLegacyRoutingPath(entry.agent) : keyRoutingPath(entry.agent);
}

/** Retired first, then the closest shutdown. */
function urgency(entry: RoutedModelDeprecation): number {
  if (entry.level === 'retired') return -1;
  return entry.days_until_shutdown ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Bell lines for the routed models that are retired or about to be. One line
 * per (key, provider, model, level): a model used in several places of the
 * same key is described by its primary use, with the others counted.
 */
export function buildDeprecationNotifications(
  routed: RoutedModelDeprecation[],
): DeprecationNotification[] {
  const groups = new Map<string, { lead: RoutedModelDeprecation; places: number }>();
  for (const entry of routed) {
    if (entry.level !== 'imminent' && entry.level !== 'retired') continue;
    const key = notificationKey(entry);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { lead: entry, places: 1 });
      continue;
    }
    group.places += 1;
    if (group.lead.role !== 'primary' && entry.role === 'primary') group.lead = entry;
  }
  return [...groups.entries()]
    .sort(([, a], [, b]) => urgency(a.lead) - urgency(b.lead))
    .map(([key, { lead, places }]) => ({
      key,
      href: placeHref(lead),
      model: lead.model,
      text: ` ${statusPhrase(lead)}. ${usagePhrase(lead, places - 1)}`,
    }));
}
