import {
  filterModelOffers,
  type ModelConnectionUsage,
  type ModelFilter,
  type ModelItem,
  type ModelOfferRow,
} from 'manifest-shared';
import { offerKey } from './model-product.js';
import type { StoreSort } from './store-view.js';

/**
 * The lines of the page. A connection named in the address and a provider
 * ticked in "Providers" both say who serves a line, so a line from either one is kept: a connection of one provider and
 * another provider never leave the list empty. Every other filter still applies.
 */
export function filterLines(items: readonly ModelItem[], filter: ModelFilter): ModelOfferRow[] {
  if (!filter.connections?.length || !filter.providers?.length) {
    return filterModelOffers(items, filter);
  }
  const key = ({ item, offer }: ModelOfferRow) => `${item.id} ${offerKey(offer)}`;
  const kept = new Set(
    [
      ...filterModelOffers(items, { ...filter, providers: [] }),
      ...filterModelOffers(items, { ...filter, connections: [] }),
    ].map(key),
  );
  return filterModelOffers(items, { ...filter, providers: [], connections: [] }).filter((row) =>
    kept.has(key(row)),
  );
}

type Usage = readonly Pick<ModelConnectionUsage, 'auth_type' | 'cost_usd' | 'tokens'>[];

/**
 * What a line weighs for the order by usage: dollars first, then tokens, since
 * the two never add up. Null when the account did not use the line.
 */
export function usageRank(usage: Usage): [number, number] | null {
  if (usage.length === 0) return null;
  const dollars = usage.reduce((total, row) => total + (row.cost_usd ?? 0), 0);
  const tokens = usage.reduce((total, row) => total + row.tokens, 0);
  return [dollars, tokens];
}

function rankOf(
  row: ModelOfferRow,
  by: StoreSort['by'],
  usageOf: (row: ModelOfferRow) => Usage,
): [number, number] | null {
  if (by === 'price') return row.offer.input_price === null ? null : [row.offer.input_price, 0];
  if (by === 'usage') return usageRank(usageOf(row));
  const context = row.offer.context_window ?? row.item.context_window;
  return context ? [context, 0] : null;
}

/**
 * By name keeps the order of the list, or turns it over. The other orders go
 * up or down, and a line with nothing to compare always comes last.
 */
export function sortRows(
  rows: readonly ModelOfferRow[],
  sort: StoreSort,
  usageOf: (row: ModelOfferRow) => Usage = () => [],
): ModelOfferRow[] {
  if (sort.by === 'name') return sort.desc ? [...rows].reverse() : [...rows];
  const way = sort.desc ? -1 : 1;
  return rows
    .map((row) => ({ row, rank: rankOf(row, sort.by, usageOf) }))
    .sort((a, b) => {
      if (!a.rank || !b.rank) return Number(!a.rank) - Number(!b.rank);
      return way * (a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1]);
    })
    .map(({ row }) => row);
}
