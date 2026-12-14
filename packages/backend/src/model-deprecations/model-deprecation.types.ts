/** What the provider does with calls to the model once it is shut down. */
export const MODEL_DEPRECATION_OUTCOMES = ['fails', 'redirected'] as const;
export type ModelDeprecationOutcome = (typeof MODEL_DEPRECATION_OUTCOMES)[number];

/**
 * How close a model is to its shutdown, computed against today's UTC date.
 * See `describeDeprecation` in `model-deprecation-level.ts` for the rules.
 */
export const MODEL_DEPRECATION_LEVELS = [
  'retired',
  'redirected',
  'imminent',
  'scheduled',
  'deprecated',
] as const;
export type ModelDeprecationLevel = (typeof MODEL_DEPRECATION_LEVELS)[number];

/** A provider as the catalogue names it, with the gateway ids that map to it. */
export interface CatalogProvider {
  slug: string;
  name: string;
  /** Gateway provider ids and aliases, lowercased. */
  aliases: readonly string[];
  url: string | null;
}

/** One deprecated model of one catalogue provider. */
export interface CatalogModel {
  /** Catalogue provider slug. */
  provider: string;
  /** The id a caller sends to that provider. */
  model: string;
  outcome: ModelDeprecationOutcome;
  /** `YYYY-MM-DD` or null. */
  announced_on: string | null;
  /** `YYYY-MM-DD` or null. */
  shutdown_on: string | null;
  replacement: string | null;
  url: string | null;
}

/** The validated catalogue, indexed for lookups. */
export interface ModelDeprecationCatalog {
  generatedAt: string | null;
  /** A shutdown this many days away or closer counts as imminent. */
  imminentDays: number;
  providers: ReadonlyMap<string, CatalogProvider>;
  /** Lowercased gateway provider id or alias to catalogue provider slug. */
  providerSlugByAlias: ReadonlyMap<string, string>;
  /** Catalogue provider slug to its models, keyed by lowercased model id. */
  modelsByProvider: ReadonlyMap<string, ReadonlyMap<string, CatalogModel>>;
  modelCount: number;
}

/** What the gateway knows about one deprecated model, as served to the dashboard. */
export interface ModelDeprecation {
  level: ModelDeprecationLevel;
  outcome: ModelDeprecationOutcome;
  shutdown_on: string | null;
  announced_on: string | null;
  /** Days from today (UTC) to `shutdown_on`. Zero or negative once passed, null without a date. */
  days_until_shutdown: number | null;
  replacement: string | null;
  url: string | null;
  /** The provider's name as the catalogue prints it. */
  provider_name: string;
}

/** A deprecation attached to the provider id and model id the gateway uses. */
export interface ModelDeprecationItem extends ModelDeprecation {
  provider: string;
  model: string;
}

export const ROUTE_PLACES = ['tier', 'specificity', 'header'] as const;
export type RoutePlace = (typeof ROUTE_PLACES)[number];
export type RouteRole = 'primary' | 'fallback';

/** A deprecated model that one of the tenant's agents currently routes to. */
export interface RoutedModelDeprecation extends ModelDeprecationItem {
  /** Agent slug, as used in dashboard URLs. */
  agent: string;
  agent_display_name: string;
  /** Which kind of routing rule holds the model. */
  where: RoutePlace;
  /** Tier slot, specificity category, or header tier name. */
  where_name: string;
  role: RouteRole;
}

export interface TenantModelDeprecations {
  /** Every deprecated model the tenant has configured or can pick. */
  items: ModelDeprecationItem[];
  /** The deprecated models live routing rules point at, one entry per place. */
  routed: RoutedModelDeprecation[];
}
