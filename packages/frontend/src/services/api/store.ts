import type { ModelItem, ModelUsage } from 'manifest-shared';
import { fetchJson } from './core.js';

/** Every model Manifest can serve, with who serves it and the account's connections. */
export async function getStoreModels(): Promise<ModelItem[]> {
  return (await fetchJson<{ models: ModelItem[] }>('/models')).models;
}

/** The account's usage of each model over 30 days. Slower than the list, so read apart. */
export async function getStoreUsage(): Promise<ModelUsage[]> {
  return (await fetchJson<{ models: ModelUsage[] }>('/models/usage')).models;
}
