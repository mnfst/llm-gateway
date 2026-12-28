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
  return isStringArray(v.models) && (v.initial === null || isStringArray(v.initial));
}

/** Whether the account uses this model of the connection. */
export function isModelSelected(
  selection: ModelSelection | null | undefined,
  modelId: string,
): boolean {
  return !selection || selection.models.includes(modelId);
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
