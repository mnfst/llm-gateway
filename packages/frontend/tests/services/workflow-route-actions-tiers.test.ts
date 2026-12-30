import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { headerTier } from './workflow-route.fixtures';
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

beforeEach(resetRouting);
afterEach(closeRoutes);

describe('a custom route', () => {
  it('is renamed and recoloured', async () => {
    const { routes } = await openRoutes();
    const read = () => routes.routes().find((candidate) => candidate.slot === 'tier-1')!;
    routing.updateHeaderTier.mockResolvedValue(
      headerTier('tier-1', { name: 'Gold', badge_color: 'amber' }),
    );
    await routes.updateRoute('tier-1', { name: 'Gold' });
    expect(routing.updateHeaderTier).toHaveBeenCalledExactlyOnceWith('demo', 'tier-1', {
      name: 'Gold',
    });
    expect(read()).toMatchObject({ name: 'Gold', color: 'amber' });
    expect(routeToast.success).toHaveBeenCalledExactlyOnceWith('Route updated');
  });

  it('is deleted, and says whether it was', async () => {
    const { routes } = await openRoutes();
    routing.deleteHeaderTier.mockRejectedValueOnce(new Error('in use'));
    await expect(routes.deleteRoute('tier-1')).resolves.toBe(false);
    expect(routes.tierIds()).toEqual(['tier-1']);
    routing.deleteHeaderTier.mockResolvedValue(undefined);
    await expect(routes.deleteRoute('tier-1')).resolves.toBe(true);
    expect(routing.deleteHeaderTier).toHaveBeenLastCalledWith('demo', 'tier-1');
    expect(routes.tierIds()).toEqual([]);
    expect(routeToast.success).toHaveBeenCalledExactlyOnceWith('Route deleted');
  });
});

describe('refreshing the models', () => {
  it('asks the connections again, then reads the routes again, once at a time', async () => {
    const { routes } = await openRoutes();
    let done!: () => void;
    routing.refreshModels.mockReturnValue(new Promise<void>((resolve) => (done = resolve)));
    const refreshing = routes.refreshModels();
    expect(routes.refreshing()).toBe(true);
    await routes.refreshModels();
    expect(routing.refreshModels).toHaveBeenCalledExactlyOnceWith('demo');
    done();
    await refreshing;
    expect(routes.refreshing()).toBe(false);
    expect(routing.tiers).toHaveBeenCalledTimes(2);
    expect(routeToast.success).toHaveBeenCalledExactlyOnceWith('Models refreshed');
  });

  it('says nothing more when the refresh failed', async () => {
    const { routes } = await openRoutes();
    routing.refreshModels.mockRejectedValue(new Error('offline'));
    await routes.refreshModels();
    expect(routes.refreshing()).toBe(false);
    expect(routeToast.success).not.toHaveBeenCalled();
  });
});
