import { describe, expect, it } from 'vitest';
import { gatewayClientSetups, mcpGatewayEndpoint } from '../../src/services/mcp-gateway-setup';

describe('mcp-gateway-setup', () => {
  it('points at /v1/mcp of this install, not at the management server', () => {
    expect(mcpGatewayEndpoint()).toBe(`${window.location.origin}/v1/mcp`);
  });

  it('gives every client the endpoint, the key and the manifest-tools entry', () => {
    const setups = gatewayClientSetups('https://m.example.com/v1/mcp', 'mnfst_abc');
    expect(setups.map(({ id }) => id)).toEqual([
      'claude-code',
      'codex',
      'opencode',
      'vibe',
      'other',
    ]);
    for (const { code } of setups) {
      expect(code).toContain('https://m.example.com/v1/mcp');
      expect(code).toContain('mnfst_abc');
      expect(code).toContain('manifest-tools');
    }
    for (const { language, code } of setups) {
      if (language === 'json') expect(() => JSON.parse(code)).not.toThrow();
    }
  });
});
