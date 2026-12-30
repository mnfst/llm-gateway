import type { ModelRoute } from 'manifest-shared';
import type { AvailableModel, HeaderTier, TierAssignment } from '../../src/services/api';
import {
  defaultKeyRoute,
  keyRoutes,
  tierKeyRoute,
  type KeyRoute,
  type RouteCatalog,
} from '../../src/services/workflow-route-view';

/** Routes, tiers and models for the tests of the Routing canvas. */

export const modelRoute = (
  model: string,
  provider = 'openai',
  over: Partial<ModelRoute> = {},
): ModelRoute => ({ provider, authType: 'api_key', model, ...over });

/** The row of the default route, as the routing API answers it. */
export const tierRow = (over: Partial<TierAssignment> = {}): TierAssignment => ({
  id: 'row-default',
  agent_id: 'agent-1',
  tier: 'default',
  override_route: null,
  auto_assigned_route: null,
  fallback_routes: null,
  updated_at: '',
  ...over,
});

/** A custom tier of the key. */
export const headerTier = (id: string, over: Partial<HeaderTier> = {}): HeaderTier => ({
  id,
  agent_id: 'agent-1',
  name: id,
  header_key: 'x-manifest-tier',
  header_value: id,
  badge_color: 'indigo',
  sort_order: 0,
  enabled: true,
  override_route: null,
  fallback_routes: null,
  created_at: '',
  updated_at: '',
  ...over,
});

/** A model the key can pick; it can stream unless told otherwise. */
export const available = (
  model_name: string,
  provider = 'openai',
  over: Partial<AvailableModel> = {},
): AvailableModel => ({
  model_name,
  provider,
  input_price_per_token: null,
  output_price_per_token: null,
  context_window: 128_000,
  capability_reasoning: false,
  capability_code: false,
  capabilities: ['stream'],
  quality_score: 1,
  ...over,
});

/** The default route of a key, with a model unless told otherwise. */
export const defaultRoute = (over: Partial<KeyRoute> = {}): KeyRoute => ({
  ...defaultKeyRoute(tierRow({ override_route: modelRoute('gpt-x') })),
  ...over,
});

/** A custom route of a key. */
export const customRoute = (id: string, over: Partial<KeyRoute> = {}): KeyRoute => ({
  ...tierKeyRoute(headerTier(id, { name: `Route ${id}` })),
  ...over,
});

export const catalogOf = (
  routes: KeyRoute[],
  models: AvailableModel[] = [available('gpt-x', 'openai', { display_name: 'GPT X' })],
): RouteCatalog => ({ routes, models, customProviders: [] });

/** A key with its default route on `gpt-x` and one custom route without a model. */
export const twoRoutes = (): RouteCatalog =>
  catalogOf(
    keyRoutes(
      [tierRow({ override_route: modelRoute('gpt-x') })],
      [headerTier('tier-1', { name: 'Premium' })],
    ),
  );
