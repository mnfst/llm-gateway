import { allowedModelKey, isModelAllowed, type AllowedModel } from './model-access';
import type { RoutePlace, RouteRole } from './model-keys';
import type { ModelRoute } from './model-route';
import type { ModelFeature } from './store';
import type { ModelModality } from './provider-params-spec';

/**
 * Where a key depends on a model: a routing rule, its own code that asks for
 * the model by name, or an earlier replacement that sends its requests there.
 */
export type ModelUsePlace = RoutePlace | 'named' | 'redirect';

/** What identifies one use of a model. A replacement copies it. */
export interface ModelUseRef {
  key: string;
  where: ModelUsePlace;
  /** Tier slot, specificity category, header tier name, or the model the code asks for. */
  where_name: string;
  role: RouteRole;
  position: number;
  /** The route as it is stored: a replacement is refused when it changed since. */
  route: ModelRoute;
}

export interface ModelUse extends ModelUseRef {
  live: boolean;
  /** The model as the account lists it: a route can write its ids otherwise. */
  listed: AllowedModel;
  /** Id of the model in the store. */
  item_id: string;
  name: string;
  /** Requests of the last 30 days that asked for it by name. Null elsewhere. */
  requests: number | null;
  /** The rule has parameters saved for this model, which do not follow to another one. */
  has_params: boolean;
}

/** A model of the account, served one way, with what choosing it takes. */
export interface ReplacementChoice extends AllowedModel {
  item_id: string;
  name: string;
  provider_name: string;
  /** The connections that have it on. None: it is only here to be compared. */
  connections: string[];
  context_window: number | null;
  features: ModelFeature[];
  output_modalities: ModelModality[] | null;
  input_price: number | null;
  output_price: number | null;
  /** Dollars per million tokens to compare with. For a plan, what the model costs elsewhere. */
  compare_price: number | null;
}

/** What a key can use, to choose a replacement for it. */
export interface ReplacingKey {
  name: string;
  display_name: string;
  platform: string | null;
  allowed: AllowedModel[] | null;
  /** The connections enabled for it. */
  connections: string[];
}

export interface ModelUses {
  uses: ModelUse[];
  keys: ReplacingKey[];
  choices: ReplacementChoice[];
}

/** One use, and what takes its place: `null` is nothing. */
export interface ModelReplacement extends ModelUseRef {
  to: ModelRoute | null;
}

/** What a replacement did, or would do. */
export interface ModelReplaced extends ModelReplacement {
  /** The rule already had the new model: the double is left out. */
  duplicate: boolean;
  /** Parameters were saved for the replaced model. The new one starts with its own defaults. */
  params_reset: boolean;
}

/** The models of one rule, as they are stored. */
export interface RuleRoutes {
  override_route: ModelRoute | null;
  auto_assigned_route: ModelRoute | null;
  fallback_routes: ModelRoute[] | null;
}

/** What puts everything back as it was, sent to the undo endpoint. */
export interface ReplaceUndo {
  rules: {
    key: string;
    where: RoutePlace;
    where_name: string;
    before: RuleRoutes;
    after: RuleRoutes;
  }[];
  redirects: {
    key: string;
    from_provider: string;
    from_model: string;
    before: ModelRoute | null;
    after: ModelRoute | null;
  }[];
}

export interface ReplaceResult {
  applied: boolean;
  changes: ModelReplaced[];
  /** Uses with no suggestion, in a dry run: each needs a choice. */
  unresolved: ModelUse[];
  undo: ReplaceUndo | null;
}

export interface RankedChoice {
  choice: ReplacementChoice;
  /** At least what the replaced model does: it can be suggested. */
  fits: boolean;
}

const sameChoice = (a: AllowedModel, b: AllowedModel) => allowedModelKey(a) === allowedModelKey(b);

/** The active models a key may use. */
export function choicesFor(
  key: Pick<ReplacingKey, 'allowed' | 'connections'>,
  choices: readonly ReplacementChoice[],
): ReplacementChoice[] {
  return choices.filter(
    (choice) =>
      choice.connections.some((id) => key.connections.includes(id)) &&
      isModelAllowed(key.allowed, choice),
  );
}

/** Whether the choice returns the same things, reads as much, and has the same features. */
function fits(from: ReplacementChoice, choice: ReplacementChoice): boolean {
  return (
    (from.output_modalities ?? []).every((kind) => choice.output_modalities?.includes(kind)) &&
    (from.context_window ?? 0) <= (choice.context_window ?? 0) &&
    from.features.every((feature) => choice.features.includes(feature))
  );
}

/**
 * The models that can take the place of another, best first. No guess and no
 * AI: the ones that do at least as much, then the ones paid the same way, then
 * the closest price.
 */
export function rankReplacements(
  from: ReplacementChoice | undefined,
  usable: readonly ReplacementChoice[],
): RankedChoice[] {
  const distance = ({ compare_price }: ReplacementChoice) =>
    from?.compare_price == null || compare_price === null
      ? Number.MAX_VALUE
      : Math.abs(compare_price - from.compare_price);
  return usable
    .filter((choice) => !from || !sameChoice(choice, from))
    .map((choice) => ({ choice, fits: !!from && fits(from, choice) }))
    .sort(
      (a, b) =>
        Number(b.fits) - Number(a.fits) ||
        Number(b.choice.authType === from?.authType) -
          Number(a.choice.authType === from?.authType) ||
        distance(a.choice) - distance(b.choice) ||
        a.choice.name.localeCompare(b.choice.name) ||
        a.choice.provider_name.localeCompare(b.choice.provider_name),
    );
}

/** The model a use stands on, as a choice to compare with. */
export function replacedModel(
  use: Pick<ModelUse, 'listed'>,
  choices: readonly ReplacementChoice[],
): ReplacementChoice | undefined {
  return choices.find((choice) => sameChoice(choice, use.listed));
}

/** The first model that does at least as much, or null when none does. */
export function suggestReplacement(
  use: ModelUse,
  { keys, choices }: Pick<ModelUses, 'keys' | 'choices'>,
): ReplacementChoice | null {
  const key = keys.find(({ name }) => name === use.key);
  const from = replacedModel(use, choices);
  // Another provider of the same model is the user's call, not a replacement.
  const usable = key ? choicesFor(key, choices).filter((c) => c.item_id !== use.item_id) : [];
  const [best] = rankReplacements(from, usable);
  return best?.fits ? best.choice : null;
}

export function choiceRoute({ provider, authType, model }: AllowedModel): ModelRoute {
  return { provider, authType, model };
}

/** The identity of a use, without what only describes it. */
export function modelUseRef(use: ModelUseRef): ModelUseRef {
  const { key, where, where_name, role, position, route } = use;
  return { key, where, where_name, role, position, route };
}

export function modelUseId({ key, where, where_name, position }: ModelUseRef): string {
  return JSON.stringify([key, where, where_name, position]);
}
