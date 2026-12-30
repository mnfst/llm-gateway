import { describe, expect, it } from 'vitest';
import { keyLegacyRoutingPath, keyRoutingPath } from '../../src/services/key-paths';

describe('keyRoutingPath', () => {
  it('leads to the Routing tab of the key, with its name encoded', () => {
    expect(keyRoutingPath('support')).toBe('/keys/support/routing');
    expect(keyRoutingPath('team a/b')).toBe('/keys/team%20a%2Fb/routing');
  });
});

describe('keyLegacyRoutingPath', () => {
  it('leads to the former Routing page of the key, under its Routing tab', () => {
    expect(keyLegacyRoutingPath('support')).toBe('/keys/support/routing/legacy');
    expect(keyLegacyRoutingPath('team a/b')).toBe('/keys/team%20a%2Fb/routing/legacy');
  });
});
