import type {
  ConnectionModels,
  ModelItem,
  ModelKey,
  ModelSelectionChange,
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

const connectionModelsPath = (id: string) =>
  `/providers/connections/${encodeURIComponent(id)}/models`;

/** The models of one connection: which the account uses, and which are new. */
export function getConnectionModels(connectionId: string): Promise<ConnectionModels> {
  // Read fresh: a draft must start from what is saved.
  return fetchJson(connectionModelsPath(connectionId), undefined, { cache: false });
}

/** These models and no other, or `null` for every model. */
export function saveConnectionModels(connectionId: string, models: string[] | null) {
  return fetchMutate(connectionModelsPath(connectionId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ models }),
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
