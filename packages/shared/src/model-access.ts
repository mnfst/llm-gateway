import type { AuthType } from './auth-types';

/**
 * Which models of one provider connection the account uses.
 *
 * `null` on the connection means every model, the ones the provider adds later
 * included. A selection holds the exact ids, so a refresh never widens it.
 */
export interface ModelSelection {
  models: string[];
  /** The choice made when the connection was added; `null` is every model. Reset goes back to it. */
  initial: string[] | null;
  /** What the connection listed when the choice was last made: anything else is new. */
  known: string[];
}

/** One model of a connection, and whether the account uses it. */
export interface ConnectionModel {
  /** The provider's own id, the one a selection holds. */
  id: string;
  name: string;
  active: boolean;
  /** The provider added it since the choice was made. */
  is_new: boolean;
}

export interface ConnectionModels {
  connection_id: string;
  provider: string;
  auth_type: AuthType;
  label: string;
  /** Every model is used, the ones the provider adds later included. */
  all: boolean;
  /** What Reset goes back to; `null` is every model. */
  initial: string[] | null;
  models: ConnectionModel[];
}

/** A change to the models of a connection: a whole new choice, or only what moves. */
export interface ModelSelectionChange {
  /** The whole choice; `null` is every model, future ones included. */
  models?: readonly string[] | null;
  activate?: readonly string[];
  deactivate?: readonly string[];
}

/** One model a key may use. A key with no list may use every active model. */
export interface AllowedModel {
  provider: string;
  authType: AuthType;
  model: string;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isModelSelection(value: unknown): value is ModelSelection {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    isStringArray(v.models) &&
    isStringArray(v.known) &&
    (v.initial === null || isStringArray(v.initial))
  );
}

/** The choice made while connecting, before the provider's list is known. */
export function firstSelection(models: readonly string[]): ModelSelection {
  return { models: [...models], initial: [...models], known: [] };
}

/** The same choice once the provider's list is known: what comes later is new. */
export function settleSelection(
  selection: ModelSelection | null | undefined,
  listed: readonly string[],
): ModelSelection | null {
  if (!selection || selection.known.length > 0) return selection ?? null;
  return { ...selection, known: [...listed] };
}

/**
 * The choice with what Manifest's catalog added to the connection since it was
 * made: those models are on until the account turns them off, as they are on a
 * connection that never chose. A provider's own later models stay off.
 */
export function withCatalogModels(
  selection: ModelSelection | null | undefined,
  added: readonly string[],
): ModelSelection | null {
  if (!selection || selection.known.length === 0) return selection ?? null;
  const fresh = added.filter(
    (id) => !selection.known.includes(id) && !selection.models.includes(id),
  );
  return fresh.length > 0 ? { ...selection, models: [...selection.models, ...fresh] } : selection;
}

/** Whether the provider added this model since the choice was made. Never when every model is used. */
export function isNewModel(selection: ModelSelection | null | undefined, modelId: string): boolean {
  return !!selection && selection.known.length > 0 && !selection.known.includes(modelId);
}

/** Whether the account uses this model of the connection. */
export function isModelSelected(
  selection: ModelSelection | null | undefined,
  modelId: string,
): boolean {
  return !selection || selection.models.includes(modelId);
}

/** The choice after a change, given every model the connection lists. */
export function applySelectionChange(
  current: ModelSelection | null | undefined,
  listed: readonly string[],
  change: ModelSelectionChange,
): ModelSelection | null {
  if (change.models === null) return null;
  // Nothing to turn off: a connection that uses every model keeps doing so.
  if (!current && !change.models && !change.deactivate?.length) return null;
  const dropped = new Set(change.deactivate);
  const next = new Set([
    ...(change.models ?? current?.models ?? listed),
    ...(change.activate ?? []),
  ]);
  return {
    models: [...next].filter((model) => !dropped.has(model)),
    initial: current?.initial ?? null,
    known: [...listed],
  };
}

export function isAllowedModel(value: unknown): value is AllowedModel {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.provider === 'string' && typeof v.authType === 'string' && typeof v.model === 'string'
  );
}

export function isAllowedModelArray(value: unknown): value is AllowedModel[] {
  return Array.isArray(value) && value.every(isAllowedModel);
}

/** Identity of an allowed model: provider ids are case-insensitive, model ids are not. */
export function allowedModelKey(entry: AllowedModel): string {
  return `${entry.provider.toLowerCase()}::${entry.authType}::${entry.model}`;
}

/** Whether a key with this list may use the model. No list allows every model; an empty one, none. */
export function isModelAllowed(
  allowed: readonly AllowedModel[] | null | undefined,
  entry: AllowedModel,
): boolean {
  if (!allowed) return true;
  const key = allowedModelKey(entry);
  return allowed.some((item) => allowedModelKey(item) === key);
}

/** One model a key can be limited to: a provider and the way the account pays it. */
export interface KeyModel extends AllowedModel {
  name: string;
  /** Off when the account turned it off: a key limited to it gets it back with the account. */
  active: boolean;
}

/** One key, the models it is limited to, and the ones its routing uses. */
export interface KeyLimit {
  name: string;
  display_name: string;
  /** `null` is no limit: every active model, future ones included. */
  allowed: AllowedModel[] | null;
  routed: AllowedModel[];
}

export interface KeyLimits {
  keys: KeyLimit[];
  /** Every model of the account, and the ones a limit still names. */
  models: KeyModel[];
}

/** A change to the limit of a key: a whole new one, or only what moves. */
export interface KeyLimitChange {
  /** The whole limit; `null` removes it. */
  models?: readonly AllowedModel[] | null;
  add?: readonly AllowedModel[];
  remove?: readonly AllowedModel[];
}

/**
 * The limit of a key after a change, given every active model. Adding to a key
 * without a limit changes nothing: it can already use the model. Removing from
 * one limits it to the other active models.
 */
export function applyKeyLimitChange(
  current: readonly AllowedModel[] | null,
  active: readonly AllowedModel[],
  change: KeyLimitChange,
): AllowedModel[] | null {
  if (change.models === null) return null;
  if (!current && !change.models && !change.remove?.length) return null;
  const dropped = new Set((change.remove ?? []).map(allowedModelKey));
  const next = new Map(
    [...(change.models ?? current ?? active), ...(change.add ?? [])].map((entry) => [
      allowedModelKey(entry),
      { provider: entry.provider, authType: entry.authType, model: entry.model },
    ]),
  );
  return [...next].filter(([key]) => !dropped.has(key)).map(([, entry]) => entry);
}
