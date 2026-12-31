import { createSignal } from 'solid-js';
import type { ProviderReliabilityRow } from './api/analytics.js';

/** A connection the user removed that still served requests in the period. */
export interface RemovedConnection {
  id: string;
  provider: string;
  auth_type: string;
  label: string;
  /** A custom provider's name, which the connection list no longer holds. */
  provider_name: string | null;
  removed_at: string;
  attempts: number;
  failed: number;
  succeeded: number;
  cost_usd: number | null;
}

const sameName = (a: string | null | undefined, b: string | null | undefined) =>
  (a || 'Default').toLowerCase() === (b || 'Default').toLowerCase();

const addCost = (a: number | null, b: number | null | undefined) => (b == null ? a : (a ?? 0) + b);

/**
 * The attempts of one live connection: by its id, and by its name for the
 * attempts recorded before the id was stored. A connection made again under a
 * removed one's name starts with none of its history.
 */
export function connectionReliability(
  rows: readonly ProviderReliabilityRow[] | undefined,
  provider: string,
  authType: string,
  connection: { id: string; label?: string | null },
): ProviderReliabilityRow | undefined {
  const mine = (rows ?? []).filter(
    (row) =>
      !row.removed_at &&
      row.provider === provider &&
      row.auth_type === authType &&
      (row.connection_id
        ? row.connection_id === connection.id
        : sameName(row.key_label, connection.label)),
  );
  if (mine.length === 0) return undefined;
  return mine.slice(1).reduce(
    (total, row) => ({
      ...total,
      attempts: total.attempts + row.attempts,
      failed: total.failed + row.failed,
      succeeded: total.succeeded + row.succeeded,
      cost_usd: addCost(total.cost_usd ?? null, row.cost_usd),
    }),
    { ...mine[0]! },
  );
}

const [erased, setErased] = createSignal<readonly string[]>([]);

/**
 * A removed connection whose history was just erased here. The server keeps its
 * answers for 30 seconds, so the list leaves it out by itself until then.
 */
export function markErased(connectionId: string): void {
  setErased((ids) => [...ids, connectionId]);
}

/** The removed connections that served requests in the period, the latest removal first. */
export function removedConnections(
  rows: readonly ProviderReliabilityRow[] | undefined,
): RemovedConnection[] {
  const byId = new Map<string, RemovedConnection>();
  for (const row of rows ?? []) {
    if (!row.removed_at || !row.connection_id || erased().includes(row.connection_id)) continue;
    const total = byId.get(row.connection_id) ?? {
      id: row.connection_id,
      provider: row.provider,
      auth_type: row.auth_type,
      label: row.key_label || 'Default',
      provider_name: row.provider_name ?? null,
      removed_at: row.removed_at,
      attempts: 0,
      failed: 0,
      succeeded: 0,
      cost_usd: null,
    };
    byId.set(row.connection_id, total);
    total.attempts += row.attempts;
    total.failed += row.failed;
    total.succeeded += row.succeeded;
    total.cost_usd = addCost(total.cost_usd, row.cost_usd);
  }
  return [...byId.values()].sort((a, b) => b.removed_at.localeCompare(a.removed_at));
}

/** What the hidden removed connections add up to: the line that offers to show them. */
export function removedSummary(list: readonly RemovedConnection[]): {
  count: number;
  attempts: number;
  cost_usd: number | null;
} {
  return list.reduce(
    (total, connection) => ({
      count: total.count + 1,
      attempts: total.attempts + connection.attempts,
      cost_usd: addCost(total.cost_usd, connection.cost_usd),
    }),
    { count: 0, attempts: 0, cost_usd: null as number | null },
  );
}
