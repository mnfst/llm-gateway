import { modelItemId, resolveModelIdentity, type ModelItem } from 'manifest-shared';

/**
 * The store id of a model as a provider names it. A model the store lists goes
 * by its offer; one that is gone from every list still resolves by its name.
 */
export function modelIdLookup(
  models: readonly ModelItem[],
): (provider: string, model: string) => string {
  const key = (provider: string, model: string) => `${provider.toLowerCase()}::${model}`;
  const byOffer = new Map(
    models.flatMap((item) =>
      item.offers.map((offer) => [key(offer.provider, offer.model), item.id] as const),
    ),
  );
  return (provider, model) =>
    byOffer.get(key(provider, model)) ?? modelItemId(resolveModelIdentity(provider, model));
}
