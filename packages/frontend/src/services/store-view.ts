import {
  AUTH_TYPES,
  MODEL_FEATURES,
  MODEL_OUTPUTS,
  type AuthType,
  type ModelConnectionUsage,
  type ModelFeature,
  type ModelFilter,
  type ModelItem,
  type StoreOffer,
} from 'manifest-shared';
import { formatCost, formatNumber } from './formatters.js';

/** How a model is paid, in the words of the dashboard. */
export const PAYMENT_LABELS: Record<AuthType, string> = {
  subscription: 'Subscription',
  api_key: 'Pay per use',
  local: 'Local',
};

export const FEATURE_LABELS: Record<ModelFeature, string> = {
  reasoning: 'Reasoning',
  tools: 'Tools',
  vision: 'Vision',
  audio: 'Audio',
  video: 'Video',
};

export const OUTPUT_LABELS: Record<(typeof MODEL_OUTPUTS)[number], string> = {
  text: 'Text',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
};

/** Dollars per million input tokens. */
export const PRICE_STEPS = [0, 0.5, 1, 5] as const;
export const CONTEXT_STEPS = [128_000, 200_000, 1_000_000] as const;

export const STORE_SORTS = ['name', 'price', 'usage', 'context'] as const;
/** What the list is ordered on, and whether the order goes down. */
export interface StoreSort {
  by: (typeof STORE_SORTS)[number];
  desc: boolean;
}
export const DEFAULT_STORE_SORT: StoreSort = { by: 'name', desc: false };

export type QueryValue = string | string[] | undefined;
export type StoreQuery = Record<string, QueryValue>;

export function queryList(value: QueryValue): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).filter((entry) => entry !== '');
}

function known<T extends string>(value: QueryValue, all: readonly T[]): T[] {
  return queryList(value).filter((entry): entry is T => (all as readonly string[]).includes(entry));
}

function amount(value: QueryValue): number | undefined {
  const [first] = queryList(value);
  const parsed = first === undefined ? NaN : Number(first);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/** The filters of the page address. A value the page does not know is left out. */
export function readStoreFilter(query: StoreQuery): ModelFilter {
  return {
    search: queryList(query['q'])[0],
    authTypes: known(query['type'], AUTH_TYPES),
    providers: queryList(query['provider']),
    connections: queryList(query['connection']),
    features: known(query['feature'], MODEL_FEATURES),
    outputs: known(query['output'], MODEL_OUTPUTS),
    maxInputPrice: amount(query['price']),
    minContext: amount(query['context']),
  };
}

/** `price` goes up and `-price` goes down. */
export function readStoreSort(query: StoreQuery): StoreSort {
  const [value = ''] = queryList(query['sort']);
  const desc = value.startsWith('-');
  const [by] = known(desc ? value.slice(1) : value, STORE_SORTS);
  return by ? { by, desc } : DEFAULT_STORE_SORT;
}

/** The address parameter of an order; none for the order the list has by itself. */
export function writeStoreSort(sort: StoreSort): string | undefined {
  if (sort.by === 'name' && !sort.desc) return undefined;
  return sort.desc ? `-${sort.by}` : sort.by;
}

/** The address parameters of the filters, the search aside: it has its own field. */
export const STORE_FILTER_PARAMS = [
  'type',
  'output',
  'provider',
  'connection',
  'feature',
  'price',
  'context',
] as const;
export type StoreFilterParam = (typeof STORE_FILTER_PARAMS)[number];

export function countStoreFilters(query: StoreQuery): number {
  return STORE_FILTER_PARAMS.reduce((total, param) => total + queryList(query[param]).length, 0);
}

/** `$0.25`, `$5`, `$0.075`: the digits a price needs and no more. */
export function formatTokenPrice(price: number): string {
  if (price === 0) return 'Free';
  const [whole, digits] = price.toFixed(price >= 1 ? 2 : 4).split('.');
  const cents = digits!.replace(/0+$/, '');
  return cents ? `$${whole}.${cents.padEnd(2, '0')}` : `$${whole}`;
}

export function formatContext(tokens: number | null): string {
  return tokens ? formatNumber(tokens) : '—';
}

function cheapest(offers: readonly StoreOffer[]): StoreOffer | undefined {
  return offers
    .filter((offer) => offer.input_price !== null)
    .sort((a, b) => a.input_price! - b.input_price!)[0];
}

/** `$5 / $30`: input, then output, for a million tokens. */
export function offerPrice(offer: StoreOffer): string {
  if (offer.input_price === null) return '—';
  const input = formatTokenPrice(offer.input_price);
  if (offer.output_price === null || offer.output_price === offer.input_price) return input;
  return `${input} / ${formatTokenPrice(offer.output_price)}`;
}

export interface PriceSummary {
  text: string;
  /** What the text is about. */
  hint: string;
}

/** What the model costs the account when it uses it, or the lowest price to get it. */
export function priceSummary(item: ModelItem): PriceSummary {
  const used = item.offers.filter((offer) => offer.connections.some((c) => c.active));
  if (used.some((offer) => offer.auth_type === 'local')) {
    return { text: 'Local', hint: 'Runs on your machine' };
  }
  const paid = cheapest(used.length > 0 ? used : item.offers);
  if (used.some((offer) => offer.auth_type === 'subscription')) {
    return paid
      ? {
          text: `Included, or ${offerPrice(paid)}`,
          hint: 'In your subscription, or per million input / output tokens',
        }
      : { text: 'Included', hint: 'In your subscription' };
  }
  if (paid) {
    return {
      text: offerPrice(paid),
      hint: `Per million input / output tokens, from ${paid.provider_name}`,
    };
  }
  return item.offers.every((offer) => offer.auth_type === 'subscription')
    ? { text: 'In a subscription', hint: 'Sold in a plan, with no price per token' }
    : { text: '—', hint: 'No published price' };
}

/**
 * Dollars of the API keys, and tokens of the rest. The two are never added up.
 * API keys whose requests have no known price say so with a dash.
 */
export function usageSummary(
  usage: readonly Pick<ModelConnectionUsage, 'auth_type' | 'cost_usd' | 'tokens'>[] | undefined,
): string {
  if (!usage?.length) return '—';
  const paid = usage.filter((row) => row.auth_type === 'api_key');
  const included = usage.filter((row) => row.auth_type !== 'api_key');
  const parts: string[] = [];
  if (paid.length > 0) {
    const known = paid.filter((row) => row.cost_usd !== null);
    const dollars = known.reduce((total, row) => total + row.cost_usd!, 0);
    parts.push((known.length > 0 && formatCost(dollars)) || '—');
  }
  if (included.length > 0) {
    parts.push(`${formatNumber(included.reduce((total, row) => total + row.tokens, 0))} tokens`);
  }
  return parts.join(' · ');
}

export interface FilterOption {
  value: string;
  label: string;
  /** The markup of a small icon shown before the label. */
  icon?: string;
  /** A short word after the label, such as "Connected". */
  note?: string;
}

/**
 * The providers the account is connected to come first, and say so. On a list
 * where every provider is connected, `note` says something else, or nothing.
 */
export function connectedFirst(
  options: readonly FilterOption[],
  connected: ReadonlySet<string>,
  note: (provider: string) => string | undefined = () => 'Connected',
): FilterOption[] {
  const mine = options.filter((option) => connected.has(option.value));
  const others = options.filter((option) => !connected.has(option.value));
  return [...mine.map((option) => ({ ...option, note: note(option.value) })), ...others];
}

const byLabel = (names: ReadonlyMap<string, string>): FilterOption[] =>
  [...names]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));

/** Every provider that serves one of the models, once, by name. */
export function providerOptions(items: readonly ModelItem[]): FilterOption[] {
  return byLabel(
    new Map(
      items.flatMap((item) => item.offers.map((offer) => [offer.provider, offer.provider_name])),
    ),
  );
}
