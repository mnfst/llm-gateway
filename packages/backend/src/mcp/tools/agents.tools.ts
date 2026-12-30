import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AGENT_CATEGORIES, AGENT_PLATFORMS } from 'manifest-shared';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { ok, result } from '../tool-result';
import { registerAgentWriteTools } from './agent-write.tools';
import { runAsDashboardRead } from '../../database/dashboard-capped-pool';

export { TAGS_SCHEMA, TAG_FILTERS_SCHEMA } from './tag-schemas';

/**
 * Agent lifecycle tools. The write path mirrors AgentsController exactly —
 * including the provider-enable compensation, because a brand-new agent that
 * cannot reach a provider is silently unroutable, and the cache invalidation
 * that keeps the key list from serving a stale roster to the dashboard.
 */
export function registerAgentTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  const invalidate = async (tenantId: string | null): Promise<void> => {
    if (tenantId) await deps.agentListCache.invalidate(tenantId);
  };

  // The dashboard caches a workspace Autofix verdict under this key; a create or
  // update that flips Autofix must drop it or the sidebar keeps the old state.
  const invalidateAutofixStatus = async (tenantId: string | null): Promise<void> => {
    if (tenantId) await deps.cacheManager.del(`${tenantId}:/api/v1/autofix/status`);
  };

  server.registerTool(
    'manifest_agent_list',
    {
      title: 'List agents',
      description: 'List the workspace keys (agents) with usage rollups and their tags.',
      inputSchema: z.strictObject({
        include_playground: z
          .boolean()
          .optional()
          .describe('Include the reserved Playground agent.'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ include_playground }) =>
      result(
        (async () => {
          const agents = await runAsDashboardRead(() =>
            deps.timeseries.getAgentList(operator.tenantId, include_playground === true),
          );
          // sparkline is a dashboard-only field — strip it so an agent's context
          // is not filled with 24 numbers it cannot use.
          return {
            agents: agents.map((agent) => {
              const rest: Record<string, unknown> = { ...agent };
              delete rest.sparkline;
              return rest;
            }),
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_get',
    {
      title: 'Get an agent',
      description: 'Fetch one key by name (slug), with its tags.',
      inputSchema: z.strictObject({ agent: z.string().min(1) }),
      annotations: { readOnlyHint: true },
    },
    async ({ agent }) =>
      result(
        (async () => ({ agent: await deps.lifecycle.findAgentInfo(operator.tenantId, agent) }))(),
      ),
  );

  server.registerTool(
    'manifest_agent_platforms',
    {
      title: 'List agent platforms',
      description: 'List valid agent platforms and categories for create/update.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      ok({
        platforms: [...AGENT_PLATFORMS],
        categories: [...AGENT_CATEGORIES],
      }),
  );

  // Everything below mutates state or returns a live secret — a read-only token
  // must not even see these tools, so the client cannot offer them.
  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return;

  registerAgentWriteTools(server, deps, operator, { invalidate, invalidateAutofixStatus });

  server.registerTool(
    'manifest_agent_delete',
    {
      title: 'Delete an agent',
      description: 'Soft-delete a key and deactivate its secret.',
      inputSchema: z.strictObject({ agent: z.string().min(1) }),
    },
    async ({ agent }) =>
      result(
        (async () => {
          await deps.lifecycle.deleteAgent(operator.tenantId, agent);
          await invalidate(operator.tenantId);
          await invalidateAutofixStatus(operator.tenantId);
          deps.eventBus.emit(operator.tenantId, 'agent', operator.userId);
          return { deleted: true, agent };
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_rotate_key',
    {
      title: 'Rotate an agent key',
      description: 'Rotate the key secret and return the new secret once.',
      inputSchema: z.strictObject({ agent: z.string().min(1) }),
    },
    async ({ agent }) =>
      result(
        (async () => {
          const info = await deps.lifecycle.findAgentInfo(operator.tenantId, agent);
          if (!info) throw new Error(`Key "${agent}" not found`);
          return await deps.apiKeys.rotateKey(operator.tenantId, agent);
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_key_show',
    {
      title: 'Show an agent key',
      description:
        'Return the key secret. Read-only access still exposes a live secret, so this requires the mcp:write scope.',
      inputSchema: z.strictObject({ agent: z.string().min(1) }),
    },
    async ({ agent }) =>
      result(
        (async () => {
          const info = await deps.lifecycle.findAgentInfo(operator.tenantId, agent);
          if (!info) throw new Error(`Key "${agent}" not found`);
          const key = await deps.apiKeys.getKeyForAgent(operator.tenantId, agent);
          return { keyPrefix: key.keyPrefix, ...(key.fullKey ? { apiKey: key.fullKey } : {}) };
        })(),
      ),
  );
}
