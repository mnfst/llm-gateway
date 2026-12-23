import type { PageLayoutId, SavedPageLayout } from 'manifest-shared';
import { fetchJson, fetchMutate } from './core.js';

interface PageLayoutResponse {
  page: PageLayoutId;
  /** What the account arranged, or null while nobody arranged the page. */
  saved: SavedPageLayout | null;
}

/** What the account arranged on a page, or null. */
export async function getPageLayout(page: PageLayoutId): Promise<SavedPageLayout | null> {
  const layout = await fetchJson<PageLayoutResponse>(`/page-layouts/${page}`, undefined, {
    cache: false,
  });
  return layout.saved;
}

/** Replaces the whole layout of a page: what "Save" sends. */
export function savePageLayout(page: PageLayoutId, layout: SavedPageLayout) {
  return fetchMutate<PageLayoutResponse>(`/page-layouts/${page}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(layout),
  });
}
