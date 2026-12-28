import type {
  ConnectionModels,
  KeyLimitChange,
  KeyLimits,
  ModelItem,
  ModelKey,
  ModelOverview,
  ModelOverviewRange,
  ModelFix,
  ModelReplacement,
  ModelSelectionChange,
  ModelsReplaced,
  ModelUses,
  ReplaceResult,
  ReplaceUndo,
  StoreUsage,
} from 'manifest-shared';
import { fetchJson, fetchMutate } from './core.js';

/** Every model Manifest can serve, with who serves it and the account's connections. */
export async function getStoreModels(): Promise<ModelItem[]> {
  return (await fetchJson<{ models: ModelItem[] }>('/models')).models;
}

/** Usage of each model and each connection over 30 days. Slower than the list, so read apart. */
export function getStoreUsage(): Promise<StoreUsage> {
  return fetchJson<StoreUsage>('/models/usage');
}

/** Every key of the account, seen from one model: which use it, and which can. */
export async function getModelKeys(id: string): Promise<ModelKey[]> {
  const path = id.split('/').map(encodeURIComponent).join('/');
  return (await fetchJson<{ keys: ModelKey[] }>(`/models/${path}/keys`)).keys;
}

/** What the account did with one model over a window, for one connection or key if asked. */
export function getModelOverview(
  id: string,
  filter: {
    range: ModelOverviewRange;
    provider?: string;
    auth_type?: string;
    connection?: string;
    agent?: string;
  },
): Promise<ModelOverview> {
  const path = id.split('/').map(encodeURIComponent).join('/');
  const query = new URLSearchParams({ range: filter.range });
  if (filter.provider) query.set('provider', filter.provider);
  if (filter.auth_type) query.set('auth_type', filter.auth_type);
  if (filter.connection) query.set('connection', filter.connection);
  if (filter.agent) query.set('agent', filter.agent);
  return fetchJson<ModelOverview>(`/models/${path}/overview?${query}`);
}

const connectionModelsPath = (id: string) =>
  `/providers/connections/${encodeURIComponent(id)}/models`;

/** The models of one connection: which the account uses, and which are new. */
export function getConnectionModels(connectionId: string): Promise<ConnectionModels> {
  // Read fresh: a draft must start from what is saved.
  return fetchJson(connectionModelsPath(connectionId), undefined, { cache: false });
}

/** These models and no other, or `null` for every model. */
/** A change that takes a model away from a route says what replaces it (`fix`), or is refused. */
export function saveConnectionModels(
  connectionId: string,
  models: string[] | null,
  fix: ModelFix = {},
): Promise<ConnectionModels & ModelsReplaced> {
  return fetchMutate(connectionModelsPath(connectionId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ models, ...fix }),
  });
}

export interface ConnectionSelectionChange extends ModelSelectionChange {
  connection_id: string;
}

/** Turns models on and off, for all the connections given or for none. */
export function changeModelSelection(changes: ConnectionSelectionChange[]) {
  return fetchMutate('/models/selection', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes }),
  });
}

/** The models each key may use, and the ones to choose from. No name reads every key. */
export function getKeyLimits(agents: readonly string[] = []): Promise<KeyLimits> {
  const query = agents.map((name) => `agent=${encodeURIComponent(name)}`).join('&');
  // Read fresh: a draft must start from what is saved.
  return fetchJson(`/agent-models${query && `?${query}`}`, undefined, { cache: false });
}

/** The same change on every key given, or on none. */
export function changeKeyLimits(
  agents: readonly string[],
  change: KeyLimitChange,
  fix: ModelFix = {},
): Promise<{ updated: number } & ModelsReplaced> {
  return fetchMutate('/agent-models', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agents, ...change, ...fix }),
  });
}

/** Where each key depends on a model, or every model of one key, and what can take its place. */
export function getModelUses(where: { model?: string; agent?: string }): Promise<ModelUses> {
  const query = new URLSearchParams(
    Object.entries(where).filter((entry): entry is [string, string] => !!entry[1]),
  );
  // Read fresh: a replacement is refused when the routing changed since.
  return fetchJson(`/models/usages?${query}`, undefined, { cache: false });
}

/** Replaces each use given, all of them or none. */
export function replaceModel(replacements: ModelReplacement[]): Promise<ReplaceResult> {
  return fetchMutate('/models/replace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ replacements }),
  });
}

/** Puts back what a replacement changed, unless something changed it since. */
export function undoReplace(undo: ReplaceUndo) {
  return fetchMutate('/models/replace/undo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(undo),
  });
}

/**
 * Removes a connection: its key is erased, its history stays. A use it served
 * is refused (409) unless `fix` says what replaces it.
 */
export function removeConnection(
  connectionId: string,
  fix: ModelFix = {},
): Promise<{ ok: true } & ModelsReplaced> {
  return fetchMutate(`/providers/connections/${encodeURIComponent(connectionId)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fix),
  });
}

/** Erases what a removed connection served, and the connection with it. Cannot be undone. */
export function eraseConnectionHistory(connectionId: string): Promise<{ ok: true }> {
  return fetchMutate(
    `/providers/connections/${encodeURIComponent(connectionId)}/history?confirm=true`,
    { method: 'DELETE' },
  );
}
