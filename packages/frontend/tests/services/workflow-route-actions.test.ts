import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIER_COLORS } from 'manifest-shared';
import {
  NEW_ROUTE_HEADER,
  newRouteColor,
  newRouteName,
} from '../../src/services/workflow-route-actions';
import { headerTier, modelRoute, tierRow } from './workflow-route.fixtures';
import {
  closeRoutes,
  openRoutes,
  resetRouting,
  routeToast,
  routing,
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

const route = async (slot: string, key = 'demo') => {
  const opened = await openRoutes(key);
  const read = () => opened.routes.routes().find((candidate) => candidate.slot === slot)!;
  return { ...opened, read };
};
const five = ['a', 'b', 'c', 'd', 'e'].map((model) => modelRoute(model));

beforeEach(resetRouting);
afterEach(closeRoutes);

describe('a new route', () => {
  it('takes the first name and the first colour no custom tier has', () => {
    expect(newRouteName([])).toBe('Route 1');
    expect(newRouteName([headerTier('a', { name: 'Premium' })])).toBe('Route 2');
    expect(newRouteName([headerTier('a', { name: ' route 2 ' })])).toBe('Route 3');
    const [first, second] = TIER_COLORS.filter(
      (color) => !['slate', 'gray', 'zinc', 'stone'].includes(color),
    );
    expect(newRouteColor([])).toBe(first);
    expect(newRouteColor([headerTier('a', { badge_color: first })])).toBe(second);
    // Once every colour is taken they are used again.
    const all = TIER_COLORS.map((color, index) => headerTier(`t${index}`, { badge_color: color }));
    expect(TIER_COLORS).toContain(newRouteColor(all));
  });

  it('is created off, reached by a header until a branch says otherwise', async () => {
    const { routes } = await openRoutes();
    const created = headerTier('tier-2', { name: 'Route 2', enabled: false });
    let answer!: (tier: unknown) => void;
    routing.createHeaderTier.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const creating = routes.createRoute();
    expect(routes.busy()).toBe('new');
    answer(created);
    await expect(creating).resolves.toEqual(created);
    expect(routing.createHeaderTier).toHaveBeenCalledExactlyOnceWith('demo', {
      name: 'Route 2',
      header_key: NEW_ROUTE_HEADER,
      header_value: 'Route 2',
      badge_color: newRouteColor([headerTier('tier-1')]),
      enabled: false,
    });
    expect(routes.busy()).toBeNull();
    expect(routes.tierIds()).toEqual(['tier-1', 'tier-2']);
    expect(routeToast.success).toHaveBeenCalledExactlyOnceWith('Route created');
  });

  it('answers nothing when it could not be created', async () => {
    const { routes } = await openRoutes();
    routing.createHeaderTier.mockRejectedValue(new Error('offline'));
    await expect(routes.createRoute()).resolves.toBeUndefined();
    expect(routes.tierIds()).toEqual(['tier-1']);
    expect(routes.busy()).toBeNull();
    expect(routeToast.success).not.toHaveBeenCalled();
  });
});

describe('the model of a route', () => {
  it('is written at once on the default route', async () => {
    const { routes, read } = await route('default');
    const row = tierRow({ override_route: modelRoute('gpt-y', 'openai', { keyLabel: 'Work' }) });
    routing.overrideTier.mockResolvedValue(row);
    await routes.setModel('default', 'gpt-y', 'openai', 'api_key', 'Work');
    expect(routing.overrideTier).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'default',
      'gpt-y',
      'openai',
      'api_key',
      'Work',
    );
    expect(read().primary).toEqual(row.override_route);
    expect(routeToast.success).toHaveBeenCalledExactlyOnceWith('Routing updated');
  });

  it('adds the row of the default route when the key had none', async () => {
    routing.tiers.mockResolvedValue([]);
    const { routes, read } = await route('default');
    expect(read().primary).toBeNull();
    routing.overrideTier.mockResolvedValue(tierRow({ override_route: modelRoute('gpt-y') }));
    await routes.setModel('default', 'gpt-y', 'openai');
    expect(read().primary).toEqual(modelRoute('gpt-y'));
  });

  it('is written on a custom route', async () => {
    const { routes, read } = await route('tier-1');
    const updated = headerTier('tier-1', { name: 'Premium', override_route: modelRoute('gpt-y') });
    routing.overrideHeaderTier.mockResolvedValue(updated);
    await routes.setModel('tier-1', 'gpt-y', 'openai', 'api_key');
    expect(routing.overrideHeaderTier).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'tier-1',
      'gpt-y',
      'openai',
      'api_key',
      undefined,
    );
    expect(read().primary).toEqual(modelRoute('gpt-y'));
  });

  it('leaves the page as it was when the write is refused', async () => {
    const { routes, read } = await route('default');
    routing.overrideTier.mockRejectedValue(new Error('offline'));
    await expect(routes.setModel('default', 'gpt-y', 'openai')).resolves.toBeUndefined();
    expect(read().primary).toEqual(modelRoute('gpt-x'));
    expect(routes.busy()).toBeNull();
    expect(routeToast.success).not.toHaveBeenCalled();
  });

  it('puts the answer of a key the page has left on no route', async () => {
    const { routes, read, openKey } = await route('default');
    let answer!: (row: unknown) => void;
    routing.overrideTier.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const writing = routes.setModel('default', 'gpt-y', 'openai');
    openKey('other');
    await vi.waitFor(() => expect(routing.tiers).toHaveBeenCalledWith('other'));
    await vi.waitFor(() => expect(routes.ready()).toBe(true));
    answer(tierRow({ override_route: modelRoute('gpt-y') }));
    await writing;
    expect(read().primary).toEqual(modelRoute('gpt-x'));
  });
});

describe('the response mode of a route', () => {
  it('is written on the default route and on a custom one', async () => {
    const { routes, read } = await route('default');
    routing.setTierResponseMode.mockResolvedValue(
      tierRow({ override_route: modelRoute('gpt-x'), response_mode: 'stream' }),
    );
    await routes.setResponseMode('default', 'stream');
    expect(routing.setTierResponseMode).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'default',
      'stream',
    );
    expect(read().responseMode).toBe('stream');
    expect(routeToast.success).toHaveBeenLastCalledWith('Every answer of this route is streamed');

    routing.setHeaderTierResponseMode.mockResolvedValue(
      headerTier('tier-1', { response_mode: 'buffered' }),
    );
    await routes.setResponseMode('tier-1', 'buffered');
    expect(routing.setHeaderTierResponseMode).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'tier-1',
      'buffered',
    );
    expect(routeToast.success).toHaveBeenLastCalledWith('Answers follow the request');
  });
});

describe('the fallbacks of a route', () => {
  it('adds one to the default route', async () => {
    const { routes, read } = await route('default');
    routing.setFallbacks.mockResolvedValue([modelRoute('gpt-y')]);
    await routes.addFallback('default', 'gpt-y', 'openai', 'api_key', 'Work');
    const added = modelRoute('gpt-y', 'openai', { keyLabel: 'Work' });
    expect(routing.setFallbacks).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'default',
      ['gpt-y'],
      [added],
    );
    expect(read().fallbacks).toEqual([added]);
    expect(routeToast.success).toHaveBeenCalledExactlyOnceWith('Fallback added');
  });

  it('adds one to a custom route, and puts one in the place of another', async () => {
    routing.headerTiers.mockResolvedValue([
      headerTier('tier-1', { fallback_routes: [modelRoute('a'), modelRoute('b')] }),
    ]);
    const { routes, read } = await route('tier-1');
    routing.setHeaderTierFallbacks.mockResolvedValue(['a', 'b', 'c']);
    await routes.addFallback('tier-1', 'c', 'openai');
    expect(routing.setHeaderTierFallbacks).toHaveBeenLastCalledWith(
      'demo',
      'tier-1',
      ['a', 'b', 'c'],
      [modelRoute('a'), modelRoute('b'), modelRoute('c')],
    );
    await routes.addFallback('tier-1', 'z', 'openai', 'api_key', undefined, 0);
    expect(read().fallbacks.map((fallback) => fallback.model)).toEqual(['z', 'b', 'c']);
    expect(routeToast.success).toHaveBeenLastCalledWith('Fallback updated');
  });

  it('adds nothing to a route that is gone, is full, or already has the model', async () => {
    routing.tiers.mockResolvedValue([
      tierRow({ override_route: modelRoute('gpt-x'), fallback_routes: five }),
    ]);
    const { routes } = await openRoutes();
    await routes.addFallback('gone', 'f', 'openai');
    await routes.addFallback('default', 'f', 'openai');
    await routes.addFallback('default', 'a', 'openai', 'api_key', undefined, 1);
    expect(routing.setFallbacks).not.toHaveBeenCalled();
    // A full route can still have one of its fallbacks replaced.
    routing.setFallbacks.mockResolvedValue([]);
    await routes.addFallback('default', 'f', 'openai', 'api_key', undefined, 4);
    expect(routing.setFallbacks).toHaveBeenCalledTimes(1);
  });

  it('writes a new order, and clears the list when the last one is removed', async () => {
    routing.tiers.mockResolvedValue([
      tierRow({ override_route: modelRoute('gpt-x'), fallback_routes: [five[0]!, five[1]!] }),
    ]);
    routing.headerTiers.mockResolvedValue([headerTier('tier-1', { fallback_routes: [five[0]!] })]);
    const { routes } = await openRoutes();
    const read = (slot: string) => routes.routes().find((r) => r.slot === slot)!.fallbacks;
    routing.setFallbacks.mockResolvedValue([]);
    await routes.setFallbacks('default', [five[1]!, five[0]!]);
    expect(routing.setFallbacks).toHaveBeenCalledExactlyOnceWith(
      'demo',
      'default',
      ['b', 'a'],
      [five[1], five[0]],
    );
    expect(read('default').map((fallback) => fallback.model)).toEqual(['b', 'a']);
    expect(routeToast.success).toHaveBeenLastCalledWith('Fallbacks updated');

    routing.clearFallbacks.mockResolvedValue(undefined);
    await routes.setFallbacks('default', []);
    expect(routing.clearFallbacks).toHaveBeenCalledExactlyOnceWith('demo', 'default');
    expect(read('default')).toEqual([]);

    routing.clearHeaderTierFallbacks.mockResolvedValue(undefined);
    await routes.setFallbacks('tier-1', []);
    expect(routing.clearHeaderTierFallbacks).toHaveBeenCalledExactlyOnceWith('demo', 'tier-1');
    expect(read('tier-1')).toEqual([]);
  });
});
