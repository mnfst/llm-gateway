import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpecificityAssignment } from '../../src/services/api';
import { usesRetiredRouting } from '../../src/services/workflow-routes';
import { available, headerTier, modelRoute, tierRow } from './workflow-route.fixtures';
import {
  closeRoutes,
  openRoutes,
  provider,
  resetRouting,
  routing,
  setPing,
} from './workflow-routes.mocks';

vi.mock('../../src/services/api.js', async () =>
  (await import('./workflow-routes.mocks')).routingApiMock(),
);
vi.mock('../../src/services/api/header-tiers.js', async () =>
  (await import('./workflow-routes.mocks')).headerTiersApiMock(),
);
vi.mock('../../src/services/toast-store.js', async () =>
  (await import('./workflow-routes.mocks')).routeToastMock(),
);
vi.mock('../../src/services/sse.js', async () =>
  (await import('./workflow-routes.mocks')).sseMock(),
);

const category = (over: Partial<SpecificityAssignment> = {}) =>
  ({
    category: 'coding',
    is_active: false,
    override_route: null,
    ...over,
  }) as SpecificityAssignment;

beforeEach(resetRouting);
afterEach(closeRoutes);

describe('usesRetiredRouting', () => {
  it('is false for a key that only has a default route', () => {
    expect(usesRetiredRouting(null, [], [])).toBe(false);
    expect(
      usesRetiredRouting(
        { enabled: false },
        [tierRow({ override_route: modelRoute('gpt-x') }), tierRow({ tier: 'simple' })],
        [category()],
      ),
    ).toBe(false);
  });

  it('is true once complexity or task-specific routing is set up', () => {
    expect(usesRetiredRouting({ enabled: true }, [], [])).toBe(true);
    const simple = tierRow({ tier: 'simple', override_route: modelRoute('small') });
    expect(usesRetiredRouting(null, [simple], [])).toBe(true);
    expect(usesRetiredRouting(null, [], [category({ is_active: true })])).toBe(true);
    expect(usesRetiredRouting(null, [], [category({ override_route: modelRoute('code') })])).toBe(
      true,
    );
  });
});

describe('the routes of a key', () => {
  it('reads the default route, the custom tiers, the models and the connections together', async () => {
    routing.models.mockResolvedValue([available('gpt-x')]);
    routing.providers.mockResolvedValue([provider('conn-1'), provider('conn-2')]);
    const { routes } = await openRoutes('my key');
    expect(routing.tiers).toHaveBeenCalledExactlyOnceWith('my key');
    expect(routes.ready()).toBe(true);
    expect(routes.error()).toBeUndefined();
    expect(routes.routes().map((route) => route.name)).toEqual(['Default', 'Premium']);
    expect(routes.catalog()).toEqual({
      routes: routes.routes(),
      models: [available('gpt-x')],
      customProviders: [],
    });
    // Only the connections this key may use.
    expect(routes.connectedProviders().map((p) => p.id)).toEqual(['conn-1']);
    expect(routes.hasProvider()).toBe(true);
    expect(routes.tierIds()).toEqual(['tier-1']);
    expect(routes.legacy()).toBe(false);
  });

  it('shows nothing while the routes are on their way', async () => {
    routing.tiers.mockReturnValue(new Promise(() => {}));
    const { createKeyRoutes } = await import('../../src/services/workflow-routes');
    const { inRoot } = await import('./workflow-routes.mocks');
    const routes = inRoot(() => createKeyRoutes(() => 'demo'));
    expect(routes.ready()).toBe(false);
    expect(routes.routes()).toEqual([]);
    expect(routes.catalog()).toEqual({ routes: [], models: [], customProviders: [] });
    expect(routes.connectedProviders()).toEqual([]);
    expect(routes.hasProvider()).toBe(false);
    expect(routes.tierIds()).toBeUndefined();
    expect(routes.legacy()).toBe(false);
  });

  it('has no provider when no connection of the key is active', async () => {
    routing.providers.mockResolvedValue([provider('conn-1', { is_active: false })]);
    const { routes } = await openRoutes();
    expect(routes.connectedProviders()).toHaveLength(1);
    expect(routes.hasProvider()).toBe(false);
  });

  it('knows a key that still uses the routing being retired', async () => {
    routing.complexity.mockResolvedValue({ enabled: true });
    const { routes } = await openRoutes();
    expect(routes.legacy()).toBe(true);
  });

  it('shows the routes without what only adds names and notices', async () => {
    const offline = new Error('offline');
    routing.enabled.mockRejectedValue(offline);
    routing.models.mockRejectedValue(offline);
    routing.customProviders.mockRejectedValue(offline);
    routing.complexity.mockRejectedValue(offline);
    routing.specificity.mockRejectedValue(offline);
    const { routes } = await openRoutes();
    expect(routes.ready()).toBe(true);
    expect(routes.catalog().models).toEqual([]);
    expect(routes.connectedProviders()).toEqual([]);
    expect(routes.legacy()).toBe(false);
  });

  it('says why the routes could not be read', async () => {
    const offline = new Error('offline');
    routing.headerTiers.mockRejectedValue(offline);
    const { routes } = await openRoutes();
    expect(routes.error()).toBe(offline);
    expect(routes.ready()).toBe(false);
    expect(routes.routes()).toEqual([]);
    routing.headerTiers.mockResolvedValue([]);
    await routes.refetch();
    expect(routes.error()).toBeUndefined();
    expect(routes.tierIds()).toEqual([]);
  });
});

describe('keeping the routes fresh', () => {
  it('reads them again when the routing changed elsewhere', async () => {
    const { routes } = await openRoutes();
    routing.headerTiers.mockResolvedValue([headerTier('tier-1'), headerTier('tier-2')]);
    setPing((count) => count + 1);
    await vi.waitFor(() => expect(routes.tierIds()).toEqual(['tier-1', 'tier-2']));
  });

  it('reads them again when the page comes back to the front, and only then', async () => {
    const { routes } = await openRoutes();
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(routing.tiers).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(routing.tiers).toHaveBeenCalledTimes(2));
    // A page that was closed listens to nothing.
    closeRoutes();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(routing.tiers).toHaveBeenCalledTimes(2);
    expect(routes.ready()).toBe(true);
    visibility.mockRestore();
  });

  it('keeps what it read when a refresh fails', async () => {
    const { routes } = await openRoutes();
    routing.tiers.mockRejectedValue(new Error('offline'));
    await routes.refetch();
    expect(routes.error()).toBeUndefined();
    expect(routes.routes().map((route) => route.name)).toEqual(['Default', 'Premium']);
  });
});

describe('another key', () => {
  it('shows nothing of the key before while the new one loads', async () => {
    const { routes, openKey } = await openRoutes();
    let answer!: (tiers: unknown[]) => void;
    routing.tiers.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    routing.headerTiers.mockResolvedValue([]);
    openKey('other');
    expect(routes.ready()).toBe(false);
    expect(routes.routes()).toEqual([]);
    answer([tierRow()]);
    await vi.waitFor(() => expect(routes.ready()).toBe(true));
    expect(routes.tierIds()).toEqual([]);
    expect(routes.routes()[0]!.primary).toBeNull();
  });

  it('does not keep the routes of the key before when the new one cannot be read', async () => {
    const { routes, openKey } = await openRoutes();
    const offline = new Error('offline');
    routing.tiers.mockRejectedValue(offline);
    openKey('other');
    await vi.waitFor(() => expect(routes.error()).toBe(offline));
    expect(routes.ready()).toBe(false);
  });
});
