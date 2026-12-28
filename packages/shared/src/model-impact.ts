import { allowedModelKey, type AllowedModel } from './model-access';
import {
  choicesFor,
  modelUseId,
  type ModelReplaced,
  type ModelReplacement,
  type ModelUse,
  type ModelUses,
  type ReplaceUndo,
} from './model-replace';

/** What keys may use and what is on: the part of the account a change of models touches. */
export type ModelAccess = Pick<ModelUses, 'keys' | 'choices'>;

function served(use: ModelUse, { keys, choices }: ModelAccess): boolean {
  const key = keys.find(({ name }) => name === use.key);
  const wanted = allowedModelKey(use.listed);
  return !!key && choicesFor(key, choices).some((choice) => allowedModelKey(choice) === wanted);
}

/**
 * The uses a change leaves without their model: live, served before, not after.
 * A route that was already broken does not count, and neither does a use the
 * same change replaces.
 */
export function lostUses(
  uses: readonly ModelUse[],
  before: ModelAccess,
  after: ModelAccess,
  replaced: ReadonlySet<string> = new Set(),
): ModelUse[] {
  return uses.filter(
    (use) =>
      use.live && !replaced.has(modelUseId(use)) && served(use, before) && !served(use, after),
  );
}

/** The account once these models are off on one connection, or on all when `models` is null. */
export function withModelsOff(
  access: ModelAccess,
  connectionId: string,
  isOn: (model: string) => boolean,
): ModelAccess {
  return {
    keys: access.keys,
    choices: access.choices.map((choice) =>
      choice.connections.includes(connectionId) && !isOn(choice.model)
        ? { ...choice, connections: choice.connections.filter((id) => id !== connectionId) }
        : choice,
    ),
  };
}

/** The account once a connection is gone. */
export function withoutConnection(access: ModelAccess, connectionId: string): ModelAccess {
  return {
    keys: access.keys.map((key) => ({
      ...key,
      connections: key.connections.filter((id) => id !== connectionId),
    })),
    choices: access.choices.map((choice) => ({
      ...choice,
      connections: choice.connections.filter((id) => id !== connectionId),
    })),
  };
}

/** The account once some keys have new limits. */
export function withKeyLimits(
  access: ModelAccess,
  limits: ReadonlyMap<string, AllowedModel[] | null>,
): ModelAccess {
  return {
    choices: access.choices,
    keys: access.keys.map((key) =>
      limits.has(key.name) ? { ...key, allowed: limits.get(key.name)! } : key,
    ),
  };
}

/** What to do with the uses a change of models leaves without their model. */
export interface ModelFix {
  /** One per use, copied from it, with what takes its place. */
  replacements?: ModelReplacement[];
  /** Every one of them takes this model of the store, or nothing (`null`). */
  replace_with?: string | null;
  /** Leave them without a model: their requests fail. */
  without_replacement?: boolean;
}

/** What a change of models replaced on the way, and what puts it back. */
export interface ModelsReplaced {
  changes: ModelReplaced[];
  undo: ReplaceUndo | null;
}
