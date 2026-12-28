import type { AuthType } from './auth-types';
import type { ModelModality } from './provider-params-spec';
import type { ModelFeature, ModelItem, StoreOffer } from './store';

/**
 * What narrows the list of models. Values of one filter combine with OR, except
 * features: asking for tools and vision means a model that does both. Filters
 * combine with AND, and those about an offer must hold on one same offer, so
 * "OpenRouter" and "under $1" never matches a model that is cheap elsewhere.
 */
export interface ModelFilter {
  search?: string;
  active?: boolean;
  makers?: readonly string[];
  features?: readonly ModelFeature[];
  /** What the model returns. One with unknown outputs does not match. */
  outputs?: readonly ModelModality[];
  /** At least this many tokens. A model with an unknown window does not match. */
  minContext?: number;
  providers?: readonly string[];
  authTypes?: readonly AuthType[];
  connections?: readonly string[];
  /** At most this many dollars per million input tokens. Unknown prices do not match. */
  maxInputPrice?: number;
}

function offerMatches(offer: StoreOffer, filter: ModelFilter): boolean {
  const { providers, authTypes, connections, maxInputPrice } = filter;
  if (providers?.length && !providers.includes(offer.provider)) return false;
  if (authTypes?.length && !authTypes.includes(offer.auth_type)) return false;
  if (
    connections?.length &&
    !offer.connections.some((connection) => connections.includes(connection.id))
  ) {
    return false;
  }
  if (maxInputPrice !== undefined) {
    return offer.input_price !== null && offer.input_price <= maxInputPrice;
  }
  return true;
}

/** Every word must start a word of the model's name, its maker, or a provider's name for it. */
function searchMatches(item: ModelItem, search: string): boolean {
  const words = normalize(search).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const text = ` ${normalize(
    [
      item.name,
      item.id,
      item.maker_name,
      ...item.offers.flatMap((offer) => [offer.model, offer.provider_name]),
    ].join(' '),
  )}`;
  return words.every((word) => text.includes(` ${word}`));
}

/** Lowercase, with punctuation as spaces, so "gpt 5.5", "gpt-5.5" and "GPT 5 5" are the same. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function matchesModelFilter(item: ModelItem, filter: ModelFilter): boolean {
  if (filter.active !== undefined && item.active !== filter.active) return false;
  if (filter.makers?.length && !filter.makers.includes(item.maker)) return false;
  if (filter.features?.some((feature) => !item.features.includes(feature))) return false;
  if (
    filter.outputs?.length &&
    !filter.outputs.some((output) => item.output_modalities?.includes(output))
  ) {
    return false;
  }
  if (filter.minContext !== undefined && (item.context_window ?? 0) < filter.minContext) {
    return false;
  }
  if (!item.offers.some((offer) => offerMatches(offer, filter))) return false;
  return filter.search === undefined || searchMatches(item, filter.search);
}

/** The matching models. A search puts first those whose name holds the words side by side. */
export function filterModels(items: readonly ModelItem[], filter: ModelFilter): ModelItem[] {
  const matches = items.filter((item) => matchesModelFilter(item, filter));
  const phrase = normalize(filter.search ?? '');
  if (!phrase) return matches;
  const inName = (item: ModelItem) => normalize(`${item.maker_name} ${item.name}`).includes(phrase);
  return [...matches.filter(inName), ...matches.filter((item) => !inName(item))];
}

/** True when one connection of the account has the model on. */
export function isOfferActive(offer: StoreOffer): boolean {
  return offer.connections.some((connection) => connection.active);
}

/** One line of the list: a model as one provider serves it, one way to pay. */
export interface ModelOfferRow {
  item: ModelItem;
  offer: StoreOffer;
}

/**
 * Every offer that matches, one line each. Each line holds the filter on its
 * own: "OpenRouter" keeps the OpenRouter lines of a model and not its other
 * ones, "active" keeps the offers turned on, and a search word may name the
 * model, its maker or that line's provider.
 */
export function filterModelOffers(
  items: readonly ModelItem[],
  filter: ModelFilter,
): ModelOfferRow[] {
  const { active, search, ...rest } = filter;
  return filterModels(items, { ...rest, search }).flatMap((item) =>
    item.offers
      .filter(
        (offer) =>
          offerMatches(offer, rest) &&
          (active === undefined || isOfferActive(offer) === active) &&
          (search === undefined || offerSearchMatches(item, offer, search)),
      )
      .map((offer) => ({ item, offer })),
  );
}

function offerSearchMatches(item: ModelItem, offer: StoreOffer, search: string): boolean {
  const words = normalize(search).split(' ').filter(Boolean);
  const text = ` ${normalize(
    [item.name, item.id, item.maker_name, offer.model, offer.provider_name].join(' '),
  )}`;
  return words.every((word) => text.includes(` ${word}`));
}

/** The lowest known price among the offers, or null when the model is only sold in plans. */
export function lowestInputPrice(item: ModelItem): number | null {
  const prices = item.offers.map((offer) => offer.input_price).filter((price) => price !== null);
  return prices.length > 0 ? Math.min(...prices) : null;
}
