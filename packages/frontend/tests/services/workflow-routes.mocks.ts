import { createRoot, createSignal } from 'solid-js';
import { expect, vi } from 'vitest';
import type { RoutingProvider } from '../../src/services/api';
import { headerTier, modelRoute, tierRow } from './workflow-route.fixtures';

/** The routing API the routes of a key are read and written with, and the toasts shown. */
export const routing = {
  tiers: vi.fn(),
  headerTiers: vi.fn(),
  providers: vi.fn(),
  enabled: vi.fn(),
  models: vi.fn(),
  customProviders: vi.fn(),
  complexity: vi.fn(),
  specificity: vi.fn(),
  overrideTier: vi.fn(),
  setTierResponseMode: vi.fn(),
  setFallbacks: vi.fn(),
  clearFallbacks: vi.fn(),
  refreshModels: vi.fn(),
  listModelParams: vi.fn(),
  setModelParams: vi.fn(),
  deleteModelParams: vi.fn(),
  createHeaderTier: vi.fn(),
  updateHeaderTier: vi.fn(),
  deleteHeaderTier: vi.fn(),
  overrideHeaderTier: vi.fn(),
  setHeaderTierFallbacks: vi.fn(),
  clearHeaderTierFallbacks: vi.fn(),
  setHeaderTierResponseMode: vi.fn(),
};
export const routeToast = { success: vi.fn(), error: vi.fn() };
export const [ping, setPing] = createSignal(0);

type Fn = (...args: unknown[]) => unknown;
const call =
  (name: keyof typeof routing): Fn =>
  (...args) =>
    routing[name](...args);

export const routingApiMock = () => ({
  getTierAssignments: call('tiers'),
  getProviders: call('providers'),
  getEnabledProviders: call('enabled'),
  getAvailableModels: call('models'),
  getCustomProviders: call('customProviders'),
  getComplexityStatus: call('complexity'),
  getSpecificityAssignments: call('specificity'),
  overrideTier: call('overrideTier'),
  setTierResponseMode: call('setTierResponseMode'),
  setFallbacks: call('setFallbacks'),
  clearFallbacks: call('clearFallbacks'),
  refreshModels: call('refreshModels'),
  listModelParams: call('listModelParams'),
  setModelParams: call('setModelParams'),
  deleteModelParams: call('deleteModelParams'),
});
export const headerTiersApiMock = () => ({
  listHeaderTiers: call('headerTiers'),
  createHeaderTier: call('createHeaderTier'),
  updateHeaderTier: call('updateHeaderTier'),
  deleteHeaderTier: call('deleteHeaderTier'),
  overrideHeaderTier: call('overrideHeaderTier'),
  setHeaderTierFallbacks: call('setHeaderTierFallbacks'),
  clearHeaderTierFallbacks: call('clearHeaderTierFallbacks'),
  setHeaderTierResponseMode: call('setHeaderTierResponseMode'),
});
export const routeToastMock = () => ({ toast: routeToast });
export const sseMock = () => ({ routingPing: ping, messagePing: () => 0 });

export const provider = (id: string, over: Partial<RoutingProvider> = {}): RoutingProvider => ({
  id,
  provider: 'openai',
  auth_type: 'api_key',
  is_active: true,
  has_api_key: true,
  label: 'Default',
  priority: 0,
  ...over,
});

/** A key with a model on its default route, one custom tier and one connection it may use. */
export function resetRouting() {
  vi.clearAllMocks();
  routing.tiers.mockResolvedValue([tierRow({ override_route: modelRoute('gpt-x') })]);
  routing.headerTiers.mockResolvedValue([headerTier('tier-1', { name: 'Premium' })]);
  routing.providers.mockResolvedValue([provider('conn-1')]);
  routing.enabled.mockResolvedValue({ enabled: ['conn-1'] });
  routing.models.mockResolvedValue([]);
  routing.customProviders.mockResolvedValue([]);
  routing.complexity.mockResolvedValue({ enabled: false });
  routing.specificity.mockResolvedValue([]);
  routing.listModelParams.mockResolvedValue([]);
}

const disposers: Array<() => void> = [];
export const closeRoutes = () => disposers.splice(0).forEach((dispose) => dispose());

/** Opens something that lives in a reactive root, closed again by `closeRoutes`. */
export function inRoot<T>(make: () => T): T {
  return createRoot((dispose) => {
    disposers.push(dispose);
    return make();
  });
}

/** The routes of a key once they are read, and the way to open another key. */
export async function openRoutes(key = 'demo') {
  const { createKeyRoutes } = await import('../../src/services/workflow-routes');
  const [name, openKey] = createSignal(key);
  const routes = inRoot(() => createKeyRoutes(name));
  await vi.waitFor(() => expect(routes.ready() || routes.error() !== undefined).toBe(true));
  return { routes, openKey };
}
