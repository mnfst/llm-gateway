import { fetchJson, fetchMutate } from './core.js';

/** One visible column of a list: its id and, when renamed, its heading. */
export interface ViewColumn {
  id: string;
  label?: string;
}

export type ListId = 'keys' | 'requests';

interface ListViewResponse {
  list: ListId;
  /** Null while the list shows its default columns. */
  columns: ViewColumn[] | null;
}

/** The columns the account chose for a list, or null for the default ones. */
export async function getListView(list: ListId): Promise<ViewColumn[] | null> {
  const view = await fetchJson<ListViewResponse>(`/list-views/${list}`, undefined, {
    cache: false,
  });
  return view.columns;
}

export function saveListView(list: ListId, columns: ViewColumn[]) {
  return fetchMutate<ListViewResponse>(`/list-views/${list}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns }),
  });
}

/** Back to the default columns. */
export function resetListView(list: ListId) {
  return fetchMutate<ListViewResponse>(`/list-views/${list}`, { method: 'DELETE' });
}
