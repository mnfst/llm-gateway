import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  AGENT_CATEGORIES,
  AGENT_PLATFORMS,
  RESERVED_LABEL_NAMES,
  validateAllowedLabels,
  validateLabelName,
  validateLabels,
} from 'manifest-shared';
import type { KeyChanges } from '../../analytics/services/agent-lifecycle.service';
import { PLAYGROUND_AGENT_SLUG } from '../../common/constants/playground.constants';
import { slugify } from '../../common/utils/slugify';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { ok, result } from '../tool-result';

const RESERVED_NAMES: ReadonlySet<string> = new Set(RESERVED_LABEL_NAMES);

/**
 * LEAD-D9 on the MCP surface. z.record copies the arguments into a new object,
 * and assigning an own "__proto__" key there sets the prototype instead, so the
 * name vanished before validateLabels ran: the call then wiped the key's
 * labels. This step reads the own keys of the raw JSON object first and
 * refuses a reserved name with the shared sentence, so nothing is written.
 */
function refuseReservedNames<T extends z.ZodType>(schema: T) {
  return z.preprocess((raw, ctx) => {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const name of Object.keys(raw)) {
        if (RESERVED_NAMES.has(name)) {
          ctx.addIssue({ code: 'custom', message: validateLabelName(name) as string });
        }
      }
    }
    return raw;
  }, schema);
}

export const LABELS_SCHEMA = refuseReservedNames(z.record(z.string(), z.string()));
const ALLOWED_LABELS_SCHEMA = refuseReservedNames(z.record(z.string(), z.array(z.string())));

/** Throws the shared validator's sentence, so the client reads exactly what is wrong. */
function assertValid(error: string | null): void {
  if (error) throw new Error(error);
}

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
      description:
        'List the workspace keys (agents) with usage rollups, their labels and allowed_labels.',
      inputSchema: z.object({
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
          const agents = await deps.timeseries.getAgentList(
            operator.tenantId,
            include_playground === true,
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
      description: 'Fetch one key by name (slug), with its labels and allowed_labels.',
      inputSchema: z.object({ agent: z.string().min(1) }),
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
      inputSchema: z.object({}),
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

  server.registerTool(
    'manifest_agent_create',
    {
      title: 'Create an agent',
      description:
        'Create a key (agent), with optional labels, and return its secret once. Store the secret immediately.',
      inputSchema: z.object({
        name: z.string().min(1).max(100),
        agent_category: z.enum(AGENT_CATEGORIES).optional(),
        agent_platform: z.enum(AGENT_PLATFORMS).optional(),
        autofix_enabled: z.boolean().optional(),
        record_messages: z.boolean().optional(),
        labels: LABELS_SCHEMA.optional().describe(
          'Labels as name: value pairs, for example {"project":"weflayr"}. A key holds 10 labels at most.',
        ),
      }),
    },
    async ({ name, agent_category, agent_platform, autofix_enabled, record_messages, labels }) =>
      result(
        (async () => {
          if (labels !== undefined) assertValid(validateLabels(labels));
          const slug = slugify(name);
          if (!slug) throw new Error('Agent name produces an empty slug');
          if (slug === PLAYGROUND_AGENT_SLUG) throw new Error('"Playground" is a reserved name');
          if (autofix_enabled === true) {
            await deps.autofixStats.recordAutofixConsent();
            await invalidateAutofixStatus(operator.tenantId);
          }
          const created = await deps.apiKeys.onboardAgent({
            tenantId: operator.tenantId,
            ownerUserId: operator.userId,
            agentName: slug,
            displayName: name.trim(),
            agentCategory: agent_category,
            agentPlatform: agent_platform,
            autofixEnabled: autofix_enabled,
            recordMessages: record_messages,
            labels,
          });
          try {
            await deps.providers.enableAllProvidersForAgent(created.agentId, created.tenantId);
          } catch (error) {
            // A committed agent with zero enabled providers is unroutable — roll
            // back rather than leave a broken key behind. If the rollback
            // itself fails the agent survives, so still drop the caches that may
            // have captured it before rethrowing the original error.
            try {
              await deps.lifecycle.deleteAgent(created.tenantId, slug);
            } catch {
              // Best effort: the caller sees the provider error either way.
            }
            await invalidate(created.tenantId);
            await invalidateAutofixStatus(created.tenantId);
            throw error;
          }
          await invalidate(created.tenantId);
          await invalidateAutofixStatus(created.tenantId);
          deps.eventBus.emit(created.tenantId, 'agent', operator.userId);
          return {
            agent: {
              id: created.agentId,
              name: slug,
              display_name: name.trim(),
              agent_category: created.agentCategory,
              agent_platform: created.agentPlatform,
              labels: created.labels,
            },
            apiKey: created.apiKey,
            ...(created.notice ? { notice: created.notice } : {}),
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_update',
    {
      title: 'Update an agent',
      description:
        'Rename a key, change its category/platform, or set its labels and allowed_labels.',
      inputSchema: z.object({
        agent: z.string().min(1),
        name: z.string().min(1).max(100).optional(),
        agent_category: z.enum(AGENT_CATEGORIES).optional(),
        agent_platform: z.enum(AGENT_PLATFORMS).optional(),
        labels: LABELS_SCHEMA.optional().describe(
          'Labels as name: value pairs, for example {"project":"weflayr"}. Replaces the key\'s labels; {} removes them. A key holds 10 labels at most.',
        ),
        allowed_labels: ALLOWED_LABELS_SCHEMA.optional().describe(
          'Restrict the key to some values of a label name, for example {"project":["demo","other"]}. Replaces the key\'s restrictions; {} removes them.',
        ),
      }),
    },
    async ({ agent, name, agent_category, agent_platform, labels, allowed_labels }) =>
      result(
        (async () => {
          // Validate first, so the client reads the shared rule's sentence.
          if (labels !== undefined) assertValid(validateLabels(labels));
          if (allowed_labels !== undefined) assertValid(validateAllowedLabels(allowed_labels));
          const changes: KeyChanges = {};
          if (name !== undefined) {
            const slug = slugify(name);
            if (!slug) throw new Error('Agent name produces an empty slug');
            if (slug === PLAYGROUND_AGENT_SLUG) {
              throw new Error('"Playground" is a reserved name');
            }
            changes.rename = { name: slug, displayName: name.trim() };
          }
          if (agent_category !== undefined) changes.agent_category = agent_category;
          if (agent_platform !== undefined) changes.agent_platform = agent_platform;
          const labelsSent = labels !== undefined || allowed_labels !== undefined;
          if (labelsSent) {
            changes.labels = labels;
            changes.allowed_labels = allowed_labels;
          }
          const output: Record<string, unknown> = { updated: agent };
          // One transaction, like PATCH /agents/:name: a refused label leaves
          // the name and the type as they were.
          if (Object.keys(changes).length > 0) {
            const saved = await deps.lifecycle.updateKey(operator.tenantId, agent, changes);
            if (labelsSent) {
              output['labels'] = saved.labels;
              output['allowed_labels'] = saved.allowed_labels;
            }
            if (saved.notice) output['notice'] = saved.notice;
            if (saved.derived) Object.assign(output, saved.derived);
          }
          await invalidate(operator.tenantId);
          deps.eventBus.emit(operator.tenantId, 'agent', operator.userId);
          return output;
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_delete',
    {
      title: 'Delete an agent',
      description: 'Soft-delete a key and deactivate its secret.',
      inputSchema: z.object({ agent: z.string().min(1) }),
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
      inputSchema: z.object({ agent: z.string().min(1) }),
    },
    async ({ agent }) =>
      result(
        (async () => {
          const info = await deps.lifecycle.findAgentInfo(operator.tenantId, agent);
          if (!info) throw new Error(`Agent "${agent}" not found`);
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
      inputSchema: z.object({ agent: z.string().min(1) }),
    },
    async ({ agent }) =>
      result(
        (async () => {
          const info = await deps.lifecycle.findAgentInfo(operator.tenantId, agent);
          if (!info) throw new Error(`Agent "${agent}" not found`);
          const key = await deps.apiKeys.getKeyForAgent(operator.tenantId, agent);
          return { keyPrefix: key.keyPrefix, ...(key.fullKey ? { apiKey: key.fullKey } : {}) };
        })(),
      ),
  );
}
