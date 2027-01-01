import type {
  ModelItem,
  ModelModality,
  ModelOfferRow,
  ModelRouteUse,
  ModelUses,
  StoreOffer,
} from 'manifest-shared';
import { SPECIFICITY_STAGES, STAGES } from './providers.js';

/** Where the account stands with a model, or with one way to get it. */
export type OfferState = 'active' | 'ready' | 'available';

/** `ready`: the provider is connected, and the model only has to be turned on. */
export function offerState(offer: StoreOffer): OfferState {
  if (offer.connections.some((connection) => connection.active)) return 'active';
  return offer.connections.length > 0 ? 'ready' : 'available';
}

/** What one more request costs: nothing with a subscription or a local model. */
function marginalPrice(offer: StoreOffer): number {
  return offer.auth_type === 'api_key' ? (offer.input_price ?? Number.MAX_VALUE) : 0;
}

/** The offers in the order that helps: in use, then one click away, then the cheapest. */
export function sortOffers(offers: readonly StoreOffer[]): StoreOffer[] {
  const rank: Record<OfferState, number> = { active: 0, ready: 1, available: 2 };
  return [...offers].sort(
    (a, b) =>
      rank[offerState(a)] - rank[offerState(b)] ||
      marginalPrice(a) - marginalPrice(b) ||
      a.provider_name.localeCompare(b.provider_name),
  );
}

/**
 * The offer Get takes: one a connection already serves (a click turns it on),
 * else the maker's own, else the cheapest to pay per use.
 */
export function chooseOffer(item: Pick<ModelItem, 'maker' | 'offers'>): StoreOffer | undefined {
  const offers = sortOffers(item.offers);
  const ready = offers.find((offer) => offerState(offer) === 'ready');
  if (ready) return ready;
  const own = offers.filter((offer) => offer.provider === item.maker);
  const paid = (list: StoreOffer[]) =>
    list
      .filter((offer) => offer.auth_type === 'api_key' && offer.input_price !== null)
      .sort((a, b) => a.input_price! - b.input_price!)[0];
  return paid(own) ?? own[0] ?? paid(offers) ?? offers[0];
}

const MODALITY_WORDS: Record<ModelModality, string> = {
  text: 'text',
  image: 'images',
  audio: 'audio',
  video: 'video',
};

function inWords(modalities: readonly ModelModality[]): string {
  const words = modalities.map((modality) => MODALITY_WORDS[modality]);
  return words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
    : words.join('');
}

/**
 * What tells the family of a model: its name and its own id, without the
 * maker in front (`gemini/gemma-3` is not a Gemini model).
 */
export function modelLogoKey(item: { id: string; name: string }): string {
  return `${item.name} ${item.id.slice(item.id.indexOf('/') + 1)}`;
}

/** One sentence made of published facts only, so it never claims a quality. */
export function describeModel(item: ModelItem): string {
  const made = `${item.name} is a model made by ${item.maker_name}.`;
  const { input_modalities: input, output_modalities: output } = item;
  if (!input?.length || !output?.length) return made;
  return `${made} It reads ${inWords(input)}, and answers with ${inWords(output)}.`;
}

/** What tells one offer of a model from the others: how it is paid, by whom, under which id. */
export function offerKey(offer: Pick<StoreOffer, 'auth_type' | 'provider' | 'model'>): string {
  return `${offer.auth_type}:${offer.provider}:${offer.model}`;
}

/** The offer of a model a key names, if the model still has it. */
export function findOffer(item: Pick<ModelItem, 'offers'>, key: string | undefined) {
  return key ? item.offers.find((offer) => offerKey(offer) === key) : undefined;
}

/** The parameter of a model's page that says which provider's offer it shows. */
export const OFFER_PARAM = 'from';

/**
 * The page of a model: `/models/openai/gpt-5`, or of the model from one
 * provider: `/models/qwen/qwen-plus?from=api_key:openrouter:qwen/qwen-plus`.
 */
export function modelHref(
  id: string,
  offer?: Pick<StoreOffer, 'auth_type' | 'provider' | 'model'>,
) {
  const cut = id.indexOf('/');
  const path = `/models/${encodeURIComponent(id.slice(0, cut))}/${encodeURIComponent(id.slice(cut + 1))}`;
  return offer ? `${path}?${OFFER_PARAM}=${encodeURIComponent(offerKey(offer))}` : path;
}

const VIEW_CUT = '~';

/** What the right panel holds for a model, or for the model from one provider. */
export function modelView(
  id: string,
  offer?: Pick<StoreOffer, 'auth_type' | 'provider' | 'model'>,
) {
  return offer ? `${id}${VIEW_CUT}${offerKey(offer)}` : id;
}

/** The model of a panel view, and the offer it names. */
export function readModelView(view: string): { id: string; offer?: string } {
  const cut = view.indexOf(VIEW_CUT);
  return cut < 0 ? { id: view } : { id: view.slice(0, cut), offer: view.slice(cut + 1) };
}

/** Whether a usage line or a route went through an offer's provider, paid its way. */
export function servedBy(
  offer: Pick<StoreOffer, 'auth_type' | 'provider'>,
  provider: string,
  authType: string,
): boolean {
  return provider.toLowerCase() === offer.provider.toLowerCase() && authType === offer.auth_type;
}

function ruleName(use: ModelRouteUse): string {
  if (use.where === 'header') return `Custom tier “${use.where_name}”`;
  if (use.where_name === 'default') return 'Default routing';
  const stage = [...STAGES, ...SPECIFICITY_STAGES].find(({ id }) => id === use.where_name);
  return `${stage?.label ?? use.where_name} requests`;
}

/** Where a key uses a model: "Default routing", "Coding requests, fallback 2". */
export function routeUseText(use: ModelRouteUse): string {
  const place =
    use.role === 'primary' ? ruleName(use) : `${ruleName(use)}, fallback ${use.position}`;
  return use.live ? place : `${place} (off)`;
}

/**
 * The keys that use the model of a line through its provider: a route names it,
 * their code asks for it by name, or a replaced model is sent to it.
 */
export function keysUsing(
  row: ModelOfferRow,
  uses: ModelUses | undefined,
): { text: string; names: string } {
  const names = new Set(
    (uses?.uses ?? [])
      .filter(
        (use) =>
          use.item_id === row.item.id &&
          servedBy(row.offer, use.listed.provider, use.listed.authType),
      )
      .map((use) => use.key),
  );
  const shown = (uses?.keys ?? [])
    .filter((key) => names.has(key.name))
    .map((key) => key.display_name);
  if (names.size === 0) return { text: '—', names: '' };
  return { text: names.size === 1 ? '1 key' : `${names.size} keys`, names: shown.join('\n') };
}
