import { createSignal } from 'solid-js';
import type { ModelRouteUse } from 'manifest-shared';

/** The cards of a key's routing page to point at: `?highlight=default,vip`. */
export const HIGHLIGHT_PARAM = 'highlight';
/** How long a card stays pointed at. */
export const HIGHLIGHT_MS = 3000;

const [cards, setCards] = createSignal<readonly string[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;

/** The routing page of a key, with the cards that hold these routes pointed at. */
export function routingHref(key: string, routes: readonly Pick<ModelRouteUse, 'where_name'>[]) {
  const href = `/keys/${encodeURIComponent(key)}/routing`;
  const names = [...new Set(routes.map((route) => route.where_name))];
  if (names.length === 0) return href;
  return `${href}?${HIGHLIGHT_PARAM}=${names.map(encodeURIComponent).join(',')}`;
}

/** The card names a `highlight` parameter holds. */
export function highlightNames(value: string | string[] | undefined): string[] {
  const raw = Array.isArray(value) ? value.join(',') : (value ?? '');
  return raw.split(',').filter(Boolean);
}

/** Points at these cards for a moment, then lets go. */
export function startHighlight(names: readonly string[], ms = HIGHLIGHT_MS): void {
  clearTimeout(timer);
  setCards(names);
  timer = setTimeout(() => setCards([]), ms);
}

/** Whether a routing card (its tier, task type or custom tier name) is pointed at. */
export const isHighlighted = (name: string): boolean => cards().includes(name);
