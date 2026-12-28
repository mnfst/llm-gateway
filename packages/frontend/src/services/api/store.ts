import type { ModelItem, StoreUsage } from 'manifest-shared';
import { fetchJson } from './core.js';

/** Every model Manifest can serve, with who serves it and the account's connections. */
export async function getStoreModels(): Promise<ModelItem[]> {
  return (await fetchJson<{ models: ModelItem[] }>('/models')).models;
}

/** Usage of each model and each connection over 30 days. Slower than the list, so read apart. */
export function getStoreUsage(): Promise<StoreUsage> {
  return fetchJson<StoreUsage>('/models/usage');
}
