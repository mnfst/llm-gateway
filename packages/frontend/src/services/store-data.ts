import { createMemo, createResource } from 'solid-js';
import type { ModelConnectionUsage } from 'manifest-shared';
import { getProviders } from './api/providers.js';
import { getStoreModels, getStoreUsage } from './api/store.js';
import { listConnections } from './connections.js';
import { createSafeResource } from './safe-resource.js';
import { checkIsSelfHosted } from './setup-status.js';
import { analyticsPing, routingPing } from './sse.js';

const NO_USAGE: readonly ModelConnectionUsage[] = [];

/** What the pages of the store read: the models, their usage and the account's connections. */
export function createStoreData() {
  const [models, { refetch }] = createSafeResource(routingPing, () => getStoreModels());
  const [usage] = createSafeResource(analyticsPing, () => getStoreUsage());
  const [providers, { refetch: refetchProviders }] = createSafeResource(routingPing, () =>
    getProviders(),
  );
  const [selfHosted] = createResource(checkIsSelfHosted);

  return {
    models,
    // `latest` keeps the list on screen while a change elsewhere reloads it.
    all: () => models.latest ?? [],
    find: (id: string) => models.latest?.find((model) => model.id === id),
    usage: () => usage.latest?.models ?? [],
    usageOf: (id: string) =>
      usage.latest?.models.find((model) => model.id === id)?.usage ?? NO_USAGE,
    usageByConnection: createMemo(
      () => new Map((usage.latest?.connections ?? []).map((row) => [row.connection_id, row])),
    ),
    usageLoading: () => usage.loading && !usage.latest,
    // A cloud install cannot reach a server on the user's machine.
    connections: createMemo(() =>
      listConnections(providers.latest?.providers ?? []).filter(
        (connection) => connection.authType !== 'local' || selfHosted() === true,
      ),
    ),
    /** Nothing read yet: an empty list says nothing about the account. */
    loadingConnections: () => !providers.latest && !providers.error,
    selfHosted: () => selfHosted() === true,
    retry: () => void refetch(),
    /** After a change made here: the lists show it at once. */
    reload: () => {
      void refetch();
      void refetchProviders();
    },
  };
}

export type StoreData = ReturnType<typeof createStoreData>;
