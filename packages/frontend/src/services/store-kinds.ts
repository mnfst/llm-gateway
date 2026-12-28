import type { StoreItemKind } from 'manifest-shared';

/** Where each kind of the store lives in the dashboard, in the order the sidebar lists them. */
export const STORE_KIND_LINKS = {
  model: { label: 'Models', href: '/models' },
} as const satisfies Record<StoreItemKind, { label: string; href: string }>;

/** The sidebar lists the kinds that exist, and no other: there is no empty heading for a kind to come. */
export const storeKindLinks = (): { kind: StoreItemKind; label: string; href: string }[] =>
  (Object.keys(STORE_KIND_LINKS) as StoreItemKind[]).map((kind) => ({
    kind,
    ...STORE_KIND_LINKS[kind],
  }));
