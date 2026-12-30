import { createResource } from 'solid-js';
import {
  deleteModelParams,
  listModelParams,
  setModelParams,
  type AgentModelParamsRow,
  type AuthType,
  type RequestParamDefaults,
} from './api.js';

/**
 * The saved parameters of a key's models, read once and kept in step with what
 * the page writes. A scope separates the default route, the task-specific
 * tiers and each custom tier, so one model can have other values on each.
 */

interface LoadedParams {
  name: string;
  rows: AgentModelParamsRow[];
}

function sameSlot(
  row: AgentModelParamsRow,
  scope: string,
  provider: string,
  authType: AuthType,
  model: string,
): boolean {
  return (
    row.scope === scope &&
    row.provider.toLowerCase() === provider.toLowerCase() &&
    row.authType === authType &&
    row.model === model
  );
}

interface Slot {
  scope: string;
  provider: string;
  authType: AuthType;
  model: string;
}

/** The rows with the saved values of one model replaced, or taken away when `saved` is null. */
function withRow(
  current: LoadedParams | undefined,
  name: string,
  slot: Slot,
  saved: AgentModelParamsRow | null,
): LoadedParams | undefined {
  if (!current || current.name !== name) return current;
  const without = current.rows.filter(
    (row) => !sameSlot(row, slot.scope, slot.provider, slot.authType, slot.model),
  );
  return { name, rows: saved ? [...without, saved] : without };
}

export function createModelParamsStore(agentName: () => string) {
  const [loaded, { mutate }] = createResource(agentName, async (name): Promise<LoadedParams> => {
    const rows = await listModelParams(name).catch(() => [] as AgentModelParamsRow[]);
    return { name, rows };
  });
  // Kept with the key they belong to: the parameters of another key are never shown.
  const rows = (): AgentModelParamsRow[] => {
    const current = loaded();
    return current && current.name === agentName() ? current.rows : [];
  };

  return {
    get(
      scope: string,
      provider: string,
      authType: AuthType,
      model: string,
    ): RequestParamDefaults | null {
      const row = rows().find((r) => sameSlot(r, scope, provider, authType, model));
      return row?.params ?? null;
    },
    /**
     * Null takes the saved values away: the dialog answers it when the person
     * goes back to what the provider does by itself.
     */
    async set(
      scope: string,
      provider: string,
      authType: AuthType,
      model: string,
      next: RequestParamDefaults | null,
    ): Promise<void> {
      const name = agentName();
      const slot = { scope, provider, authType, model };
      const saved =
        next === null
          ? (await deleteModelParams(name, slot), null)
          : await setModelParams(name, { ...slot, params: next });
      mutate((current) => withRow(current, name, slot, saved));
    },
  };
}

export type ModelParamsStore = ReturnType<typeof createModelParamsStore>;
