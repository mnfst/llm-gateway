import { AUTH_TYPES } from '../src/auth-types';

describe('AUTH_TYPES', () => {
  it('contains api_key, subscription, and local', () => {
    expect(AUTH_TYPES).toEqual(['api_key', 'subscription', 'local']);
  });
});
