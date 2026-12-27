import { createMemo, createResource } from 'solid-js';
import { getAgents } from './api/agents.js';
import { agentPing } from './sse.js';

export interface KeyPlatform {
  platform: string | null;
  category: string | null;
}

interface KeyRow {
  agent_name: string;
  agent_platform?: string | null;
  agent_category?: string | null;
}

/**
 * Every key's platform and category, by key name, refreshed when a key
 * changes: a page that lists keys looks their icon up with it. A failed key
 * list answers undefined for every name, so the generic key icon shows.
 */
export function createKeyPlatformLookup(): (name: string) => KeyPlatform | undefined {
  const [keyList] = createResource(
    () => ({ _agentPing: agentPing() }),
    async () => {
      try {
        const data = (await getAgents()) as { agents?: KeyRow[] } | null;
        return data?.agents ?? [];
      } catch {
        return [];
      }
    },
  );
  const byName = createMemo(
    () =>
      new Map(
        (keyList() ?? []).map((k) => [
          k.agent_name,
          { platform: k.agent_platform ?? null, category: k.agent_category ?? null },
        ]),
      ),
  );
  return (name) => byName().get(name);
}
