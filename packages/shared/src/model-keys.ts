import type { ModelRoute } from './model-route';

/** The kinds of routing rule that can hold a model. */
export const ROUTE_PLACES = ['tier', 'specificity', 'header'] as const;
export type RoutePlace = (typeof ROUTE_PLACES)[number];
export type RouteRole = 'primary' | 'fallback';

/** One place where a key's routing holds a model. */
export interface ModelRouteUse {
  where: RoutePlace;
  /** Tier slot, specificity category, or header tier name. */
  where_name: string;
  role: RouteRole;
  /** 0 for the primary model, then the rank of the fallback. */
  position: number;
  /** False when the rule exists but no request goes through it today. */
  live: boolean;
  route: ModelRoute;
}

/** One key of the account, seen from one model. */
export interface ModelKey {
  name: string;
  display_name: string;
  platform: string | null;
  /** Whether a request sent with this key can be served by the model. */
  can_use: boolean;
  /** Limited to a list of models, so it never gets another one by itself. */
  limited: boolean;
  routes: ModelRouteUse[];
  /** Requests of the last 30 days whose own code asked for the model by name. */
  named: { requests: number; last_at: string } | null;
  /** The replaced models whose requests now go to this one. */
  redirects: string[];
}

/** Whether the key depends on the model: its routing holds it, its code names it, or a replacement leads to it. */
export function keyUsesModel(key: ModelKey): boolean {
  return key.routes.length > 0 || key.named !== null || key.redirects.length > 0;
}
