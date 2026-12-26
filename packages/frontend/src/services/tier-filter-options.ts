import { ALL_TIERS, TIER_LABELS_ALL, TIERS } from 'manifest-shared';

export interface TierFilterOption {
  label: string;
  value: string;
  description?: string;
}

/**
 * Shown under the complexity tiers. Complexity routing is being retired: keys
 * that still use it keep writing these tiers, the others only have old ones.
 */
export const RETIRED_TIER_DESCRIPTION = 'Complexity routing, being retired';

/** Tiers routing still writes today, in the order the filter lists them. */
const CURRENT_TIERS = ['default', 'direct', 'playground'] as const;
const RETIRED_TIERS: readonly string[] = TIERS;

/** True for a complexity tier (simple…reasoning), from complexity routing, which is being retired. */
export function isRetiredTier(tier: string | null | undefined): boolean {
  return !!tier && RETIRED_TIERS.includes(tier);
}

/** The badge bubble of a request's complexity tier. */
export const RETIRED_TIER_BUBBLE =
  'Routed by complexity routing, which is being retired. Keys that still use it keep these tiers.';

function tierLabel(tier: string): string {
  const known = (TIER_LABELS_ALL as Readonly<Record<string, string>>)[tier];
  return known ?? tier.charAt(0).toUpperCase() + tier.slice(1);
}

function option(tier: string): TierFilterOption {
  return RETIRED_TIERS.includes(tier)
    ? { label: tierLabel(tier), value: tier, description: RETIRED_TIER_DESCRIPTION }
    : { label: tierLabel(tier), value: tier };
}

/**
 * The built-in tiers of the Requests "Tier" filter, in two groups: only the tiers the
 * requests in range actually carry, so a new account no longer sees the four
 * complexity tiers it can never match. `current` holds the tiers routing still
 * writes for every key; `retired` holds the complexity tiers (simple…reasoning),
 * marked as being retired, which only keys still on complexity routing write. The
 * page lists `retired` last, after its custom and task-specific tiers.
 *
 * `present` is undefined while the options load, or from a server that does
 * not report tiers: every built-in tier is then offered, as before. A tier
 * picked from the URL stays listed even when the range no longer holds it, so
 * the control never shows a value it does not offer.
 */
export function builtInTierOptions(
  present: readonly string[] | undefined,
  selected: string,
): { current: TierFilterOption[]; retired: TierFilterOption[] } {
  const known = present ?? [...ALL_TIERS, 'default'];
  const wanted = new Set(known);
  if (selected && !selected.includes(':')) wanted.add(selected);
  const isCurrent = (tier: string) => (CURRENT_TIERS as readonly string[]).includes(tier);
  const current = [
    ...CURRENT_TIERS.filter((tier) => wanted.has(tier)),
    ...[...wanted].filter((tier) => !isCurrent(tier) && !RETIRED_TIERS.includes(tier)).sort(),
  ];
  return {
    current: current.map(option),
    retired: RETIRED_TIERS.filter((tier) => wanted.has(tier)).map(option),
  };
}
