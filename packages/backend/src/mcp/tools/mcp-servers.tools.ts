import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { MCP_TOOL_CALL_STATUSES, type McpServerDetail } from 'manifest-shared';
import { runAsDashboardRead } from '../../database/dashboard-capped-pool';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';
import { AGENT_REF, SERVER_REF, resolveServer, visibleServer } from './mcp-server-view';
import { registerMcpServerWriteTools } from './mcp-server-write.tools';

function withoutTools<T extends McpServerDetail>(server: T) {
  const { tools: _tools, skipped_tools: _skipped, ...summary } = server;
  return summary;
}

/**
 * The MCP servers whose tools Manifest gives to keys at `/v1/mcp`. Not this
 * server, which manages Manifest. Same services as the dashboard and the CLI.
 */
export function registerMcpServerTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  const forAgent = async (agentName: string) => {
    const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName);
    return deps.mcpAccess.listForAgent(agent.tenant_id, agent.id);
  };

  server.registerTool(
    'manifest_mcp_server_list',
    {
      title: 'List connected MCP servers',
      description:
        'The external MCP servers connected to this workspace. Each key gets the tools of the servers ' +
        'that are on for it, at /v1/mcp. With agent, also says for each server whether it is on for that ' +
        'key (enabled) and which tools the key may call (allowed_tools, null for every tool).',
      inputSchema: z.strictObject({ agent: AGENT_REF.optional() }),
      annotations: { readOnlyHint: true },
    },
    async ({ agent }) =>
      result(
        (async () => ({
          servers: agent
            ? (await forAgent(agent)).map((row) => visibleServer(operator, withoutTools(row)))
            : (await deps.mcpServers.list(operator.tenantId)).map((row) =>
                visibleServer(operator, row),
              ),
        }))(),
      ),
  );

  server.registerTool(
    'manifest_mcp_server_get',
    {
      title: 'Get a connected MCP server',
      description:
        'One connected MCP server with its tools, the tools agents cannot see (skipped_tools) and why the ' +
        'last connection failed (last_error). Names and descriptions of tools are written by the server.',
      inputSchema: z.strictObject({ server: SERVER_REF }),
      annotations: { readOnlyHint: true },
    },
    async ({ server: ref }) =>
      result(
        (async () => {
          const { id } = await resolveServer(deps, operator, ref);
          return visibleServer(operator, await deps.mcpServers.get(operator.tenantId, id));
        })(),
      ),
  );

  server.registerTool(
    'manifest_mcp_tool_calls',
    {
      title: 'Get MCP tool calls',
      description:
        'The log of tool calls keys made through /v1/mcp, newest first: key, server, tool, outcome and ' +
        'duration. Arguments and results are not kept. One page per call, next_cursor for the next one.',
      inputSchema: z.strictObject({
        agent: AGENT_REF.optional(),
        server: SERVER_REF.optional(),
        status: z.enum(MCP_TOOL_CALL_STATUSES).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        cursor: z.string().min(1).max(500).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ agent, server: ref, ...rest }) =>
      result(
        (async () => {
          const filters = {
            ...rest,
            ...(agent ? { agent_name: agent } : {}),
            ...(ref ? { server_id: (await resolveServer(deps, operator, ref)).id } : {}),
          };
          return runAsDashboardRead(() => deps.mcpToolCalls.list(operator.tenantId, filters));
        })(),
      ),
  );

  if (operator.scopes.has(MCP_WRITE_SCOPE)) registerMcpServerWriteTools(server, deps, operator);
}
