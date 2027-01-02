import { z } from 'zod';
import type { McpServerSummary } from 'manifest-shared';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';

export const SERVER_REF = z
  .string()
  .min(1)
  .max(64)
  .describe('The id of the MCP server, or its prefix (slug), from manifest_mcp_server_list.');
export const AGENT_REF = z.string().min(1).max(100);

/** Finds a server of the operator's tenant by id or prefix. */
export async function resolveServer(
  deps: McpToolDeps,
  operator: McpOperator,
  ref: string,
): Promise<McpServerSummary> {
  const servers = await deps.mcpServers.list(operator.tenantId);
  const server = servers.find(({ id, slug }) => id === ref || slug === ref);
  if (!server) throw new Error(`No MCP server "${ref}". See manifest_mcp_server_list.`);
  return server;
}

/** A URL can carry a secret in its query, so the values are hidden. */
function maskQuery(url: string): string {
  const parsed = new URL(url);
  for (const name of new Set(parsed.searchParams.keys())) parsed.searchParams.set(name, 'hidden');
  return parsed.toString();
}

/** What a token may see of a server: how it is set up needs the write scope. */
export function visibleServer<T extends McpServerSummary>(operator: McpOperator, server: T) {
  const { url, auth_type, has_credentials, header_names, ...rest } = server;
  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return rest;
  return { ...rest, url: maskQuery(url), auth_type, has_credentials, header_names };
}
