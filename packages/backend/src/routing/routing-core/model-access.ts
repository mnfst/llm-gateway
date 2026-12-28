import { isModelSelected, type AllowedModel, type ModelSelection } from 'manifest-shared';
import { normalizeProviderModel } from '../../common/utils/anthropic-model-id';
import { expandProviderNames } from '../../common/utils/provider-aliases';

/** Who turned a model off: the limit of the key, or the choice of the account. */
export type ModelRefusal = 'key' | 'account';

export interface RefusedModel {
  model: string;
  by: ModelRefusal;
}

export interface RequestedRoute {
  provider: string;
  /** Unknown on a legacy route: any connection type may then serve it. */
  authType?: string | null;
  model: string;
}

/** Whether the limit of a key lets a route through. No limit lets everything through. */
export function isRouteInLimit(
  limit: readonly AllowedModel[] | null,
  { provider, authType, model }: RequestedRoute,
): boolean {
  if (!limit) return true;
  const names = expandProviderNames([provider]);
  const wanted = normalizeProviderModel(provider, model);
  return limit.some(
    (entry) =>
      names.has(entry.provider.toLowerCase()) &&
      (!authType || entry.authType === authType) &&
      normalizeProviderModel(entry.provider, entry.model) === wanted,
  );
}

/** Whether the account uses this model on a connection, however its id is written. */
export function isServedBy(
  selection: ModelSelection | null | undefined,
  provider: string,
  model: string,
): boolean {
  if (isModelSelected(selection, model)) return true;
  const wanted = normalizeProviderModel(provider, model);
  return selection!.models.some((id) => normalizeProviderModel(provider, id) === wanted);
}

export class ModelRefusedError extends Error {
  constructor(readonly refused: RefusedModel) {
    super(`The model "${refused.model}" is turned off ${REFUSED_FOR[refused.by]}`);
  }
}

/** How the errors name who turned the model off. */
export const REFUSED_FOR: Record<ModelRefusal, string> = {
  key: 'for this key',
  account: 'in this account',
};
