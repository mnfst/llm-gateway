import { ModelRoute, isModelRoute, isModelRouteArray, routeEquals } from '../src/model-route';

describe('routeEquals', () => {
  const base: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o' };

  it('returns true for two null routes', () => {
    expect(routeEquals(null, null)).toBe(true);
  });

  it('returns true for two undefined routes', () => {
    expect(routeEquals(undefined, undefined)).toBe(true);
  });

  it('returns false when only one side is null', () => {
    expect(routeEquals(base, null)).toBe(false);
    expect(routeEquals(null, base)).toBe(false);
  });

  it('returns false when only one side is undefined', () => {
    expect(routeEquals(base, undefined)).toBe(false);
    expect(routeEquals(undefined, base)).toBe(false);
  });

  it('returns true for identical routes', () => {
    expect(routeEquals(base, { ...base })).toBe(true);
  });

  it('compares provider case-insensitively', () => {
    expect(routeEquals(base, { ...base, provider: 'OpenAI' })).toBe(true);
    expect(routeEquals(base, { ...base, provider: 'OPENAI' })).toBe(true);
  });

  it('returns false when providers differ semantically', () => {
    expect(routeEquals(base, { ...base, provider: 'anthropic' })).toBe(false);
  });

  it('returns false when models differ', () => {
    expect(routeEquals(base, { ...base, model: 'gpt-5' })).toBe(false);
  });

  it('returns false when authType differs', () => {
    expect(routeEquals(base, { ...base, authType: 'subscription' })).toBe(false);
  });

  it('treats null and undefined inputs as not equal to a real route', () => {
    expect(routeEquals(null, undefined)).toBe(false);
    expect(routeEquals(undefined, null)).toBe(false);
  });

  it('compares keyLabel case-insensitively and trims whitespace', () => {
    expect(routeEquals({ ...base, keyLabel: 'Work' }, { ...base, keyLabel: 'work' })).toBe(true);
    expect(routeEquals({ ...base, keyLabel: '  Work  ' }, { ...base, keyLabel: 'work' })).toBe(
      true,
    );
  });

  it('treats whitespace-only and empty keyLabel as equivalent to null/undefined', () => {
    expect(routeEquals({ ...base, keyLabel: '' }, { ...base, keyLabel: null })).toBe(true);
    expect(routeEquals({ ...base, keyLabel: '   ' }, base)).toBe(true);
    expect(routeEquals({ ...base, keyLabel: undefined }, base)).toBe(true);
  });

  it('returns false when keyLabel pins differ', () => {
    expect(routeEquals({ ...base, keyLabel: 'Work' }, { ...base, keyLabel: 'Personal' })).toBe(
      false,
    );
    expect(routeEquals({ ...base, keyLabel: 'Work' }, base)).toBe(false);
  });
});

describe('isModelRoute', () => {
  it('returns true for a valid ModelRoute object', () => {
    expect(isModelRoute({ provider: 'openai', authType: 'api_key', model: 'gpt-4o' })).toBe(true);
  });

  it('returns false for null', () => {
    expect(isModelRoute(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(isModelRoute(undefined)).toBe(false);
  });

  it('returns false for a primitive', () => {
    expect(isModelRoute('openai/gpt-4o')).toBe(false);
    expect(isModelRoute(42)).toBe(false);
    expect(isModelRoute(true)).toBe(false);
  });

  it('returns false when provider is missing', () => {
    expect(isModelRoute({ authType: 'api_key', model: 'gpt-4o' })).toBe(false);
  });

  it('returns false when authType is missing', () => {
    expect(isModelRoute({ provider: 'openai', model: 'gpt-4o' })).toBe(false);
  });

  it('returns false when model is missing', () => {
    expect(isModelRoute({ provider: 'openai', authType: 'api_key' })).toBe(false);
  });

  it('returns false when any field is the wrong type', () => {
    expect(isModelRoute({ provider: 1, authType: 'api_key', model: 'gpt-4o' })).toBe(false);
    expect(isModelRoute({ provider: 'openai', authType: null, model: 'gpt-4o' })).toBe(false);
    expect(isModelRoute({ provider: 'openai', authType: 'api_key', model: 99 })).toBe(false);
  });

  it('does not validate the AuthType string contents (structural guard only)', () => {
    // The type guard intentionally only checks `typeof === string`. AuthType
    // value validity is enforced elsewhere in the read pipeline, so a
    // non-canonical string still passes the structural shape check.
    expect(isModelRoute({ provider: 'openai', authType: 'mystery', model: 'm' })).toBe(true);
  });

  it('accepts null/undefined/missing keyLabel', () => {
    expect(isModelRoute({ provider: 'openai', authType: 'api_key', model: 'm', keyLabel: null }))
      .toBe(true);
    expect(
      isModelRoute({ provider: 'openai', authType: 'api_key', model: 'm', keyLabel: undefined }),
    ).toBe(true);
    expect(isModelRoute({ provider: 'openai', authType: 'api_key', model: 'm', keyLabel: 'Work' }))
      .toBe(true);
  });

  it('rejects a non-string keyLabel', () => {
    expect(isModelRoute({ provider: 'openai', authType: 'api_key', model: 'm', keyLabel: 1 })).toBe(
      false,
    );
    expect(
      isModelRoute({ provider: 'openai', authType: 'api_key', model: 'm', keyLabel: ['Work'] }),
    ).toBe(false);
    expect(isModelRoute({ provider: 'openai', authType: 'api_key', model: 'm', keyLabel: {} })).toBe(
      false,
    );
  });
});

describe('isModelRouteArray', () => {
  const valid: ModelRoute = { provider: 'openai', authType: 'api_key', model: 'gpt-4o' };

  it('returns true for an empty array', () => {
    expect(isModelRouteArray([])).toBe(true);
  });

  it('returns true for an array of valid routes', () => {
    expect(isModelRouteArray([valid, { ...valid, model: 'gpt-5' }])).toBe(true);
  });

  it('returns false when not an array', () => {
    expect(isModelRouteArray(null)).toBe(false);
    expect(isModelRouteArray(undefined)).toBe(false);
    expect(isModelRouteArray(valid)).toBe(false);
    expect(isModelRouteArray('foo')).toBe(false);
  });

  it('returns false when any entry is invalid', () => {
    expect(isModelRouteArray([valid, { provider: 'openai' }])).toBe(false);
    expect(isModelRouteArray([valid, null])).toBe(false);
    expect(isModelRouteArray([valid, 'gpt-4o'])).toBe(false);
  });
});
