import type { ListViewColumn, ListViewId, SavedListView } from 'manifest-shared';
import { fetchJson } from './core.js';

/** One column of a list: its id and, when renamed, its heading. */
export type ViewColumn = ListViewColumn;
export type ListId = ListViewId;

interface ListViewResponse {
  list: ListId;
  /** What the account arranged, or null while nobody arranged the list. */
  saved: SavedListView | null;
}

/**
 * What the account arranged on a list, or null. The dashboard works the view
 * out from it itself (`resolveListView`), so the columns follow the keys' tags
 * as they change on the page.
 */
export async function getListView(list: ListId): Promise<SavedListView | null> {
  const view = await fetchJson<ListViewResponse>(`/list-views/${list}`, undefined, {
    cache: false,
  });
  return view.saved;
}
