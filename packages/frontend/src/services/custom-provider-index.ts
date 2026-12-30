import { createSignal } from 'solid-js';
import type { CustomProviderData } from './api/routing.js';

/**
 * What the dashboard knows about the workspace's custom providers, by id.
 *
 * Request rows, charts and breadcrumbs only carry `custom:<id>`. A provider
 * connected from Manifest's catalog is stored as a custom provider too, so
 * every surface asks here whether that id is one of them. Filled each time the
 * list is read (`getCustomProviders`).
 */
export type KnownCustomProvider = Pick<
  CustomProviderData,
  'id' | 'name' | 'base_url' | 'catalog_provider_id'
>;

const PREFIX = 'custom:';

const [known, setKnown] = createSignal<ReadonlyMap<string, KnownCustomProvider>>(new Map());

export function rememberCustomProviders(list: readonly KnownCustomProvider[]): void {
  setKnown(new Map(list.map((cp) => [cp.id, cp])));
}

/** The id in `custom:<id>` or in a stored model id, `custom:<id>/<model>`. */
export function customProviderId(ref: string | null | undefined): string | null {
  if (!ref?.startsWith(PREFIX)) return null;
  return ref.slice(PREFIX.length).split('/', 1)[0] || null;
}

/** The custom provider behind a `custom:<id>` reference, once the list was read. Reactive. */
export function knownCustomProvider(
  ref: string | null | undefined,
): KnownCustomProvider | undefined {
  const id = customProviderId(ref);
  return id ? known().get(id) : undefined;
}

/**
 * True for a provider someone typed in, which the dashboard labels "Custom". One
 * connected from Manifest's catalog is not, and neither is one not read yet, so
 * the label never flashes on it. Reactive.
 */
export function isHandAddedProvider(ref: string | null | undefined): boolean {
  const provider = knownCustomProvider(ref);
  return !!provider && !provider.catalog_provider_id;
}
