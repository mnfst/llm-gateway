import { describe, expect, it } from 'vitest';
import { effectiveTierRoute } from '../../src/services/effective-tier-route.js';

const picked = { provider: 'openai', authType: 'api_key' as const, model: 'gpt-4o' };
const auto = { provider: 'anthropic', authType: 'api_key' as const, model: 'claude-haiku' };

describe('effectiveTierRoute', () => {
  it('prefers the model picked by hand', () => {
    expect(effectiveTierRoute({ override_route: picked, auto_assigned_route: auto })).toBe(picked);
  });

  it('falls back to the route an older version assigned', () => {
    expect(effectiveTierRoute({ override_route: null, auto_assigned_route: auto })).toBe(auto);
  });

  it('answers null when the tier routes nowhere, or is missing', () => {
    expect(effectiveTierRoute({ override_route: null, auto_assigned_route: null })).toBeNull();
    expect(effectiveTierRoute({})).toBeNull();
    expect(effectiveTierRoute(undefined)).toBeNull();
  });
});
