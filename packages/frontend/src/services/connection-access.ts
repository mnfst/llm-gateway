import { enableProviderForAgent } from './api/routing.js';

interface ConnectionRow {
  id: string;
  is_active: boolean;
}

/**
 * Remembers the active connections of the last SUCCESSFUL provider load. A
 * failed load leaves the previous answer (or null) in place, so a diff never
 * mistakes every existing connection for a new one.
 */
export function trackActiveConnections() {
  let active: Set<string> | null = null;
  return {
    observe(rows: ConnectionRow[]): void {
      active = new Set(rows.filter((row) => row.is_active).map((row) => row.id));
    },
    current: (): Set<string> | null => active,
  };
}

/** Connections active in `after` but not in `before`: new, or reconnected after a disconnect. */
export function newlyActiveConnections(
  before: Set<string> | null,
  after: Set<string> | null,
): string[] {
  if (!before || !after) return [];
  return [...after].filter((id) => !before.has(id));
}

/**
 * A new connection is enabled only on the key it was connected for. The
 * workspace Providers page connects through the first key (the API path is per
 * key) but belongs to no key in particular, so it enables what it connected on
 * every key, as the page always has.
 */
export async function enableOnEveryKey(connectionIds: string[], keyNames: string[]): Promise<void> {
  for (const connectionId of connectionIds) {
    for (const keyName of keyNames) {
      try {
        await enableProviderForAgent(keyName, connectionId);
      } catch {
        // fetchMutate already surfaced the error; the key's Providers tab can retry.
      }
    }
  }
}
