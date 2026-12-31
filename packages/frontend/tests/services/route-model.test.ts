import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreOffer } from 'manifest-shared';

const api = vi.hoisted(() => ({
  getTierAssignments: vi.fn(),
  overrideTier: vi.fn(),
  resetTier: vi.fn(),
  setFallbacks: vi.fn(),
  clearFallbacks: vi.fn(),
}));
vi.mock('../../src/services/api/routing.js', () => api);

import { addToKey, defaultTier, mainRoute, offerRoute } from '../../src/services/route-model';

const flash = { provider: 'gemini', authType: 'api_key' as const, model: 'flash' };
const pro = { provider: 'gemini', authType: 'api_key' as const, model: 'pro', keyLabel: 'Work' };
const lite = { provider: 'gemini', authType: 'api_key' as const, model: 'lite' };
const tier = (over: object = {}) => ({
  tier: 'default',
  override_route: null,
  auto_assigned_route: null,
  fallback_routes: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of Object.values(api)) fn.mockResolvedValue(undefined);
});

describe('route of an offer', () => {
  it('is the provider, the way to pay and the model', () => {
    const offer = { provider: 'gemini', auth_type: 'api_key', model: 'lite' } as StoreOffer;
    expect(offerRoute(offer)).toEqual(lite);
  });

  it('reads the default tier and its main model', async () => {
    api.getTierAssignments.mockResolvedValue([
      tier({ tier: 'simple' }),
      tier({ auto_assigned_route: flash }),
    ]);
    const found = await defaultTier('k');
    expect(mainRoute(found)).toEqual(flash);
    expect(mainRoute(tier({ override_route: pro, auto_assigned_route: flash }) as never)).toEqual(
      pro,
    );
    expect(mainRoute(undefined)).toBeNull();
  });
});

describe('adding a model to a key', () => {
  it('makes it the main model, and undo puts the chosen one back', async () => {
    api.getTierAssignments.mockResolvedValue([tier({ override_route: pro })]);
    const undo = await addToKey('k', lite, 'main');
    expect(api.overrideTier).toHaveBeenCalledWith('k', 'default', 'lite', 'gemini', 'api_key');
    await undo();
    expect(api.overrideTier).toHaveBeenLastCalledWith(
      'k',
      'default',
      'pro',
      'gemini',
      'api_key',
      'Work',
    );
  });

  it('undoes a main model with no chosen one before by resetting the tier', async () => {
    api.getTierAssignments.mockResolvedValue([tier({ auto_assigned_route: flash })]);
    const undo = await addToKey('k', lite, 'main');
    await undo();
    expect(api.resetTier).toHaveBeenCalledWith('k', 'default');
  });

  it('adds it as the last fallback, and undo puts the list back', async () => {
    api.getTierAssignments.mockResolvedValue([tier({ fallback_routes: [pro] })]);
    const undo = await addToKey('k', lite, 'fallback');
    expect(api.setFallbacks).toHaveBeenCalledWith('k', 'default', ['pro', 'lite'], [pro, lite]);
    await undo();
    expect(api.setFallbacks).toHaveBeenLastCalledWith('k', 'default', ['pro'], [pro]);
  });

  it('clears the fallbacks on undo when there were none', async () => {
    api.getTierAssignments.mockResolvedValue([]);
    const undo = await addToKey('k', lite, 'fallback');
    expect(api.setFallbacks).toHaveBeenCalledWith('k', 'default', ['lite'], [lite]);
    await undo();
    expect(api.clearFallbacks).toHaveBeenCalledWith('k', 'default');
  });
});
