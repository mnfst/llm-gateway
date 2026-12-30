import {
  modelParamsScopeForHeaderTier,
  modelParamsScopeForTier,
  type TierColor,
  type WorkflowDefinition,
  type WorkflowInferenceNode,
  type WorkflowIssue,
  type WorkflowNode,
} from 'manifest-shared';
import type {
  AvailableModel,
  CustomProviderData,
  HeaderTier,
  ModelRoute,
  ResponseMode,
  TierAssignment,
} from './api.js';
import { effectiveTierRoute } from './effective-tier-route.js';
import { stripCustomPrefix } from './routing-utils.js';

/**
 * A route of a key, as the Routing canvas reads it: a model, its fallbacks,
 * its parameters and its response mode. A key has its default route and one
 * route per custom tier. A Model step names the route it sends a request to;
 * the route itself is stored with the key's routing, not with the steps.
 */
export interface KeyRoute {
  /** Null for the default route, else the id of the custom tier. */
  id: string | null;
  /** What the routing API calls the route: `default`, or the id of the custom tier. */
  slot: string;
  name: string;
  /** The colour of a custom tier; the default route has none. */
  color: TierColor | null;
  primary: ModelRoute | null;
  fallbacks: ModelRoute[];
  responseMode: ResponseMode;
  /** Where the saved parameters of the route's models are kept. */
  paramsScope: string;
}

/** What the canvas shows of a key's routing: its routes, and what names a model. */
export interface RouteCatalog {
  /** The default route first, then the custom tiers in their order. */
  routes: KeyRoute[];
  models: AvailableModel[];
  customProviders: CustomProviderData[];
}

export const DEFAULT_ROUTE_SLOT = 'default';
export const DEFAULT_ROUTE_NAME = 'Default';
/** The most fallbacks a route takes, as on the routing API. */
export const MAX_FALLBACKS = 5;
export const NO_MODEL = 'No model yet';
/** What a Model step says when the custom tier it names is gone. */
export const ROUTE_GONE = 'This route no longer exists';

export const EMPTY_CATALOG: RouteCatalog = { routes: [], models: [], customProviders: [] };

export function defaultKeyRoute(tier: TierAssignment | undefined): KeyRoute {
  return {
    id: null,
    slot: DEFAULT_ROUTE_SLOT,
    name: DEFAULT_ROUTE_NAME,
    color: null,
    primary: effectiveTierRoute(tier),
    fallbacks: tier?.fallback_routes ?? [],
    responseMode: tier?.response_mode ?? 'buffered',
    paramsScope: modelParamsScopeForTier(DEFAULT_ROUTE_SLOT),
  };
}

export function tierKeyRoute(tier: HeaderTier): KeyRoute {
  return {
    id: tier.id,
    slot: tier.id,
    name: tier.name,
    color: tier.badge_color,
    primary: tier.override_route,
    fallbacks: tier.fallback_routes ?? [],
    responseMode: tier.response_mode ?? 'buffered',
    paramsScope: modelParamsScopeForHeaderTier(tier.id),
  };
}

/** The routes of a key: the default one, then its custom tiers in the order they are checked. */
export function keyRoutes(tiers: TierAssignment[], headerTiers: HeaderTier[]): KeyRoute[] {
  const sorted = [...headerTiers].sort((a, b) => a.sort_order - b.sort_order);
  return [
    defaultKeyRoute(tiers.find((tier) => tier.tier === DEFAULT_ROUTE_SLOT)),
    ...sorted.map(tierKeyRoute),
  ];
}

/** A route by the id a Model step or a run names; undefined when the tier is gone. */
export function findRoute(routes: readonly KeyRoute[], id: string | null): KeyRoute | undefined {
  return routes.find((route) => route.id === id);
}

/** The route a Model step uses; undefined while it has none, or when its tier is gone. */
export function routeOfStep(
  node: Pick<WorkflowInferenceNode, 'source' | 'tier'>,
  routes: readonly KeyRoute[],
): KeyRoute | undefined {
  if (node.source === 'routing') return findRoute(routes, null);
  return node.tier ? findRoute(routes, node.tier) : undefined;
}

/** A route as the picker and the fallback list read a tier of the routing page. */
export function routeAsTier(route: KeyRoute): TierAssignment {
  return {
    id: route.slot,
    agent_id: '',
    tier: route.slot,
    override_route: route.primary,
    auto_assigned_route: null,
    fallback_routes: route.fallbacks.length > 0 ? route.fallbacks : null,
    response_mode: route.responseMode,
    updated_at: '',
  };
}

function sameProvider(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The model of the catalogue a route points to, on the same provider when it is there. */
export function routeModelInfo(
  route: ModelRoute | null,
  models: AvailableModel[],
): AvailableModel | undefined {
  if (!route) return undefined;
  const exact = models.find(
    (m) => m.model_name === route.model && sameProvider(m.provider, route.provider),
  );
  return exact ?? models.find((m) => m.model_name === route.model);
}

/** Display name of the model a route points to, falling back to its id. */
export function routeModelLabel(route: ModelRoute | null, models: AvailableModel[]): string {
  if (!route) return NO_MODEL;
  return routeModelInfo(route, models)?.display_name || stripCustomPrefix(route.model);
}

/** "+2 fallbacks", "+1 fallback"; null when the route has none. */
export function fallbackCount(route: KeyRoute): string | null {
  const count = route.fallbacks.length;
  if (count === 0) return null;
  return `+${count} ${count === 1 ? 'fallback' : 'fallbacks'}`;
}

/** True for a route that streams every answer, whatever the request asks for. */
export function routeStreams(route: KeyRoute): boolean {
  return route.responseMode === 'stream';
}

/** True for a model that cannot stream: a route that always streams passes over it. */
export function cannotStream(route: ModelRoute, catalog: Pick<RouteCatalog, 'models'>): boolean {
  return !(routeModelInfo(route, catalog.models)?.capabilities?.includes('stream') ?? false);
}

/** The fallbacks with the one at `index` moved one place up (-1) or down (1). */
export function moveFallback(
  fallbacks: readonly ModelRoute[],
  index: number,
  delta: -1 | 1,
): ModelRoute[] {
  const to = index + delta;
  const next = [...fallbacks];
  if (index < 0 || index >= next.length || to < 0 || to >= next.length) return next;
  const [moved] = next.splice(index, 1);
  next.splice(to, 0, moved!);
  return next;
}

/** True for a Model step a step sits behind: that step reads the whole answer before it leaves. */
export function answerIsChecked(definition: WorkflowDefinition, node: WorkflowNode): boolean {
  if (node.type !== 'inference') return false;
  const next = node.outputs.next;
  return !!next && definition.nodes.some((step) => step.id === next);
}

/**
 * The order the steps are written in the page: as they are laid out, except
 * that the Model steps of the default route come before those of the custom
 * routes. A keyboard and a screen reader then meet the default model first.
 */
export function stepOrder(definition: WorkflowDefinition, ids: readonly string[]): string[] {
  const models = new Map<string, WorkflowInferenceNode>();
  for (const node of definition.nodes) if (node.type === 'inference') models.set(node.id, node);
  const slots = ids.filter((id) => models.has(id));
  const sorted = [
    ...slots.filter((id) => models.get(id)!.source === 'routing'),
    ...slots.filter((id) => models.get(id)!.source !== 'routing'),
  ];
  let next = 0;
  return ids.map((id) => (models.has(id) ? sorted[next++]! : id));
}

/**
 * What must be fixed on the Model steps whose custom tier was deleted, in the
 * words of the other issues. Nothing while the tiers of the key are not known.
 */
export function routeIssues(
  definition: WorkflowDefinition,
  tierIds: readonly string[] | undefined,
): WorkflowIssue[] {
  if (!tierIds) return [];
  const issues: WorkflowIssue[] = [];
  for (const node of definition.nodes) {
    if (node.type !== 'inference' || node.source !== 'tier' || !node.tier) continue;
    if (tierIds.includes(node.tier)) continue;
    issues.push({
      nodeId: node.id,
      port: null,
      code: 'missing_model',
      message: `${node.label || 'Model'}: its route no longer exists, choose another one`,
    });
  }
  return issues;
}
