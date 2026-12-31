import {
  makerDisplayName,
  modelItemId,
  resolveModelIdentity,
  type AuthType,
  type ModelCapability,
  type ModelFeature,
  type ModelItem,
  type ModelModality,
  type StoreOffer,
  type StoreOfferConnection,
} from 'manifest-shared';

/** One model as one provider sells it, before the offers of a model are put together. */
export interface CatalogEntry {
  provider: string;
  providerName: string;
  authType: AuthType;
  model: string;
  name?: string | null;
  inputPricePerToken?: number | null;
  outputPricePerToken?: number | null;
  contextWindow?: number | null;
  reasoning?: boolean;
  capabilities?: readonly ModelCapability[];
  inputModalities?: readonly ModelModality[];
  outputModalities?: readonly ModelModality[];
  connection?: StoreOfferConnection;
  /** The model's name in the gateway's own API, for a connected provider. */
  requestModel?: string;
}

const perMillion = (price: number | null | undefined): number | null =>
  price == null ? null : Number((price * 1_000_000).toFixed(6));

const offerKey = (provider: string, authType: AuthType, model: string): string =>
  `${provider.toLowerCase()}::${authType}::${model}`;

/**
 * Turns the entries of every provider into one item per model.
 *
 * Entries are read in order: the first that states a fact (name, context
 * window, modalities) wins, except that the maker's own entry always names its
 * model. Features add up, since each source only lists what it knows.
 */
export class StoreCatalogBuilder {
  private readonly items = new Map<string, ModelItem>();
  private readonly offers = new Map<string, StoreOffer>();
  private readonly entries: { entry: CatalogEntry; offer: boolean }[] = [];
  /** Who makes the models of each name, to place the names a host lists as its own. */
  private readonly makersBySlug = new Map<string, Set<string>>();
  private readonly hostBySlug = new Map<string, string>();

  /** `offer: false` keeps the facts of the entry without offering the model there. */
  add(entry: CatalogEntry, { offer = true }: { offer?: boolean } = {}): void {
    this.entries.push({ entry, offer });
    const { maker, slug } = resolveModelIdentity(entry.provider, entry.model);
    if (maker === entry.provider.toLowerCase()) return;
    this.makersBySlug.set(slug, (this.makersBySlug.get(slug) ?? new Set()).add(maker));
  }

  private place({ entry, offer }: { entry: CatalogEntry; offer: boolean }): void {
    const item = this.itemFor(entry);
    if (entry.name && entry.name !== entry.model) {
      const ownName = entry.provider === item.maker;
      if (ownName || item.name === item.id) item.name = entry.name;
    }
    item.context_window ??= entry.contextWindow ?? null;
    item.input_modalities ??= entry.inputModalities ? [...entry.inputModalities] : null;
    item.output_modalities ??= entry.outputModalities ? [...entry.outputModalities] : null;
    for (const feature of featuresOf(entry)) {
      if (!item.features.includes(feature)) item.features.push(feature);
    }
    if (offer) this.addOffer(item, entry);
  }

  build(): ModelItem[] {
    for (const entry of this.entries) this.place(entry);
    for (const item of this.items.values()) {
      if (item.name === item.id) item.name = item.id.slice(item.maker.length + 1);
    }
    return [...this.items.values()]
      .filter((item) => item.offers.length > 0)
      .sort((a, b) => a.maker_name.localeCompare(b.maker_name) || a.name.localeCompare(b.name));
  }

  private itemFor(entry: CatalogEntry): ModelItem {
    const identity = resolveModelIdentity(entry.provider, entry.model);
    // A host's own name for a model says nothing of its maker. When exactly one
    // maker has a model of that name, it is that one. With none, the hosts that
    // list the name share it under the first of them.
    if (identity.maker === entry.provider.toLowerCase()) {
      const makers = this.makersBySlug.get(identity.slug);
      if (makers?.size === 1) identity.maker = [...makers][0];
      if (!makers) {
        const host = this.hostBySlug.get(identity.slug) ?? identity.maker;
        this.hostBySlug.set(identity.slug, host);
        identity.maker = host;
      }
    }
    const id = modelItemId(identity);
    const existing = this.items.get(id);
    if (existing) return existing;

    const item: ModelItem = {
      kind: 'model',
      id,
      name: id,
      maker: identity.maker,
      maker_name:
        identity.maker === entry.provider ? entry.providerName : makerDisplayName(identity.maker),
      active: false,
      context_window: null,
      input_modalities: null,
      output_modalities: null,
      features: [],
      offers: [],
    };
    this.items.set(id, item);
    return item;
  }

  private addOffer(item: ModelItem, entry: CatalogEntry): void {
    const key = offerKey(entry.provider, entry.authType, entry.model);
    let offer = this.offers.get(key);
    if (!offer) {
      offer = {
        provider: entry.provider,
        provider_name: entry.providerName,
        auth_type: entry.authType,
        model: entry.model,
        request_model: null,
        input_price: null,
        output_price: null,
        context_window: null,
        connections: [],
      };
      this.offers.set(key, offer);
      item.offers.push(offer);
    }
    // A plan has no price per token: a price there would read as an extra cost.
    if (entry.authType === 'api_key') {
      offer.input_price ??= perMillion(entry.inputPricePerToken);
      offer.output_price ??= perMillion(entry.outputPricePerToken);
    }
    offer.context_window ??= entry.contextWindow ?? null;
    offer.request_model ??= entry.requestModel ?? null;
    if (entry.connection) {
      offer.connections.push(entry.connection);
      item.active ||= entry.connection.active;
    }
  }
}

function featuresOf(entry: CatalogEntry): ModelFeature[] {
  const input = new Set<string>(entry.inputModalities);
  const features: ModelFeature[] = [];
  if (entry.reasoning) features.push('reasoning');
  if (entry.capabilities?.includes('tools')) features.push('tools');
  if (input.has('image')) features.push('vision');
  if (input.has('audio')) features.push('audio');
  if (input.has('video')) features.push('video');
  return features;
}
