import 'reflect-metadata';
import { McpModule } from './mcp.module';
import { McpController } from './mcp.controller';
import { McpWorkflowServices } from './workflow-services';

// The auth instance is ESM-only and cannot be required by Jest; the module
// graph only needs its names.
jest.mock('../auth/auth.instance', () => ({
  auth: {},
  authOrigin: 'http://localhost:3001',
  authIssuerForHost: jest.fn(),
  mcpResourceForHost: jest.fn(),
  MCP_READ_SCOPE: 'mcp:read',
}));
jest.mock('@better-auth/mcp', () => ({ createMcpProtectedRequestHandler: jest.fn() }));
jest.mock('better-auth/oauth2', () => ({ createDpopReplayStore: jest.fn() }));
jest.mock('better-auth/node', () => ({ fromNodeHeaders: jest.fn() }));

type Token = abstract new (...args: never[]) => unknown;

function metadata<T>(key: string, target: object): T[] {
  return (Reflect.getMetadata(key, target) as T[] | undefined) ?? [];
}

/** Everything a module hands to the modules that import it, re-exported modules included. */
function exportedBy(module: object, seen = new Set<object>()): Set<unknown> {
  if (seen.has(module)) return new Set();
  seen.add(module);
  const imports = new Set(metadata<object>('imports', module));
  const tokens = new Set<unknown>();
  for (const exported of metadata<object>('exports', module)) {
    tokens.add(exported);
    if (imports.has(exported)) for (const token of exportedBy(exported, seen)) tokens.add(token);
  }
  return tokens;
}

describe('McpModule', () => {
  const available = new Set<unknown>(metadata<unknown>('providers', McpModule));
  for (const imported of metadata<object>('imports', McpModule)) {
    for (const token of exportedBy(imported)) available.add(token);
  }

  // A service that no imported module exports stops the whole backend at boot,
  // and no unit spec of the tools would notice.
  it('imports a module that exports each service of the workflow and guardrail tools', () => {
    const injected = metadata<Token>('design:paramtypes', McpWorkflowServices);
    expect(injected).toHaveLength(7);
    for (const token of injected) {
      expect({ token: token.name, available: available.has(token) }).toEqual({
        token: token.name,
        available: true,
      });
    }
  });

  it('provides the bundle the controller injects', () => {
    expect(metadata<Token>('design:paramtypes', McpController)).toContain(McpWorkflowServices);
    expect(available.has(McpWorkflowServices)).toBe(true);
  });
});
