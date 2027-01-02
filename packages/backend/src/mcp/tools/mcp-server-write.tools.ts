import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  isMcpServerSlug,
  MCP_SERVER_AUTH_TYPES,
  MCP_SERVER_NAME_MAX_LENGTH,
} from 'manifest-shared';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';
import { AGENT_REF, SERVER_REF, resolveServer, visibleServer } from './mcp-server-view';

const NAME = z.string().trim().min(1).max(MCP_SERVER_NAME_MAX_LENGTH);
const URL_FIELD = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .describe('The Streamable HTTP address of the server.');
const OPTIONAL_FIELDS = {
  slug: z
    .string()
    .refine(isMcpServerSlug, 'Use at most 32 lowercase letters, digits and hyphens.')
    .optional()
    .describe('Prefix of the tool names agents see (<slug>_<tool>). Comes from the name if unset.'),
  auth_type: z
    .enum(MCP_SERVER_AUTH_TYPES)
    .optional()
    .describe('Comes from token or headers if unset. "none" removes stored credentials.'),
  token: z.string().min(1).max(8192).optional().describe('Bearer token. Never returned.'),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Custom headers to sign in with. Replaces the stored ones. Values are never returned.',
    ),
};

/** Everything that changes the MCP servers or what a key may do with them. */
export function registerMcpServerWriteTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  const { tenantId } = operator;

  server.registerTool(
    'manifest_mcp_server_add',
    {
      title: 'Connect an MCP server',
      description:
        'Connect an external MCP server and read its tools. It is saved even when it does not answer: ' +
        'last_error then says why. It is off for every key until manifest_mcp_server_access turns it on.',
      inputSchema: z.strictObject({ name: NAME, url: URL_FIELD, ...OPTIONAL_FIELDS }),
    },
    async (input) =>
      result(deps.mcpServers.create(tenantId, input).then((row) => visibleServer(operator, row))),
  );

  server.registerTool(
    'manifest_mcp_server_update',
    {
      title: 'Update an MCP server',
      description:
        'Change the name, address, prefix or credentials of a connected MCP server, then read its tools ' +
        'again. Fields left out keep their value. Moving to another origin needs the credentials again. ' +
        'The url this server answers hides query values: do not send it back.',
      inputSchema: z.strictObject({
        server: SERVER_REF,
        name: NAME.optional(),
        url: URL_FIELD.optional(),
        ...OPTIONAL_FIELDS,
      }),
      annotations: { idempotentHint: true },
    },
    async ({ server: ref, ...input }) =>
      result(
        (async () => {
          const { id } = await resolveServer(deps, operator, ref);
          return visibleServer(operator, await deps.mcpServers.update(tenantId, id, input));
        })(),
      ),
  );

  server.registerTool(
    'manifest_mcp_server_refresh',
    {
      title: 'Read the tools of an MCP server again',
      description: 'Also tests the connection: last_error is null when the server answered.',
      inputSchema: z.strictObject({ server: SERVER_REF }),
      annotations: { idempotentHint: true },
    },
    async ({ server: ref }) =>
      result(
        (async () => {
          const { id } = await resolveServer(deps, operator, ref);
          return visibleServer(operator, await deps.mcpServers.refresh(tenantId, id));
        })(),
      ),
  );

  server.registerTool(
    'manifest_mcp_server_delete',
    {
      title: 'Delete an MCP server',
      description:
        'Disconnect an MCP server from the workspace. Every key loses its tools at once, and its stored ' +
        'credentials are deleted. Past calls stay in the log.',
      inputSchema: z.strictObject({ server: SERVER_REF }),
      annotations: { destructiveHint: true },
    },
    async ({ server: ref }) =>
      result(
        (async () => {
          const { id, slug } = await resolveServer(deps, operator, ref);
          await deps.mcpServers.remove(tenantId, id);
          return { deleted: true, id, slug };
        })(),
      ),
  );

  registerAccessTool(server, deps, operator);
}

function registerAccessTool(server: McpServer, deps: McpToolDeps, operator: McpOperator): void {
  server.registerTool(
    'manifest_mcp_server_access',
    {
      title: 'Set what a key may do with an MCP server',
      description:
        'Turn a connected MCP server on or off for one key, and choose the tools the key may call. ' +
        'Fields left out keep their value. Applies to the next call the key makes.',
      inputSchema: z.strictObject({
        agent: AGENT_REF,
        server: SERVER_REF,
        enabled: z.boolean().optional(),
        allowed_tools: z
          .array(z.string().min(1))
          .max(1000)
          .nullable()
          .optional()
          .describe(
            'Tool names as the MCP server gives them, without the prefix. null allows every tool, ' +
              'the ones the server adds later included.',
          ),
      }),
      annotations: { idempotentHint: true },
    },
    async ({ agent: agentName, server: ref, ...access }) =>
      result(
        (async () => {
          if (access.enabled === undefined && access.allowed_tools === undefined) {
            throw new Error('Give enabled, allowed_tools or both.');
          }
          const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName);
          const { id } = await resolveServer(deps, operator, ref);
          return visibleServer(
            operator,
            await deps.mcpAccess.set(agent.tenant_id, agent.id, id, access),
          );
        })(),
      ),
  );
}
