import type { ModelOfferRow } from 'manifest-shared';
import type { StoreSort } from './store-view.js';

function rankOf({ item, offer }: ModelOfferRow, sort: StoreSort): number {
  if (sort === 'price') return offer.input_price ?? Number.MAX_VALUE;
  return -(offer.context_window ?? item.context_window ?? 0);
}

/** By name keeps the order of the list; the others put the cheapest or the widest first. */
export function sortRows(rows: readonly ModelOfferRow[], sort: StoreSort): ModelOfferRow[] {
  if (sort === 'name') return [...rows];
  return rows
    .map((row) => ({ row, rank: rankOf(row, sort) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
}
