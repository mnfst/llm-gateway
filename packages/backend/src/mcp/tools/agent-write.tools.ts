import { McpServer } from '@modelcontextprotocol/server';
import { QueryFailedError } from 'typeorm';
import { z } from 'zod';
import {
  AGENT_CATEGORIES,
  AGENT_PLATFORMS,
  MAX_TAGS_PER_KEY,
  validateTagName,
  validateTags,
} from 'manifest-shared';
import type { KeyChanges } from '../../analytics/services/key-update';
import { keySlug } from '../../analytics/controllers/key-update-body';
import { tagFieldsSent } from '../../tags/key-tags';
import { McpOperator } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { result } from '../tool-result';
import { TAGS_SCHEMA } from './tag-schemas';

/** Drops the caches a key write makes stale. */
export interface AgentWriteCaches {
  invalidate(tenantId: string | null): Promise<void>;
  invalidateAutofixStatus(tenantId: string | null): Promise<void>;
}

/** Throws the shared validator's sentence, so the client reads exactly what is wrong. */
function assertValid(error: string | null): void {
  if (error) throw new Error(error);
}

const CREATE_SCHEMA = z.strictObject({
  name: z.string().min(1).max(100),
  agent_category: z.enum(AGENT_CATEGORIES).optional(),
  agent_platform: z.enum(AGENT_PLATFORMS).optional(),
  autofix_enabled: z.boolean().optional(),
  record_messages: z.boolean().optional(),
  tags: TAGS_SCHEMA.optional().describe(
    'Tags as name: value pairs, for example {"project":"weflayr"}. Every request of the key carries them.',
  ),
});

const UPDATE_SCHEMA = z.strictObject({
  agent: z.string().min(1),
  name: z.string().min(1).max(100).optional(),
  agent_category: z.enum(AGENT_CATEGORIES).optional(),
  agent_platform: z.enum(AGENT_PLATFORMS).optional(),
  set_tags: TAGS_SCHEMA.optional().describe(
    'Adds or changes tags and leaves the others, for example {"team":"growth"}. Use this to add a tag.',
  ),
  unset_tags: z
    .array(z.string())
    .max(MAX_TAGS_PER_KEY)
    .optional()
    .describe('Removes tags by name, for example ["team"]. Applied after set_tags.'),
  tags: TAGS_SCHEMA.optional().describe(
    'Replaces every tag of the key; {} removes them all. Use set_tags to add one.',
  ),
});

type CreateArgs = z.infer<typeof CREATE_SCHEMA>;
type UpdateArgs = z.infer<typeof UPDATE_SCHEMA>;

/** onboardAgent, with the unique-name violation answered as a sentence. */
async function onboard(
  deps: McpToolDeps,
  params: Parameters<McpToolDeps['apiKeys']['onboardAgent']>[0],
) {
  try {
    return await deps.apiKeys.onboardAgent(params);
  } catch (error) {
    if (error instanceof QueryFailedError && /unique|duplicate/i.test(error.message)) {
      throw new Error(`A key named "${params.agentName}" already exists`);
    }
    throw error;
  }
}

async function createAgent(
  deps: McpToolDeps,
  operator: McpOperator,
  caches: AgentWriteCaches,
  args: CreateArgs,
) {
  if (args.tags !== undefined) assertValid(validateTags(args.tags));
  const slug = keySlug(args.name);
  if (args.autofix_enabled === true) {
    await deps.autofixStats.recordAutofixConsent();
    await caches.invalidateAutofixStatus(operator.tenantId);
  }
  const created = await onboard(deps, {
    tenantId: operator.tenantId,
    ownerUserId: operator.userId,
    agentName: slug,
    displayName: args.name.trim(),
    agentCategory: args.agent_category,
    agentPlatform: args.agent_platform,
    autofixEnabled: args.autofix_enabled,
    recordMessages: args.record_messages,
    tags: args.tags,
  });
  try {
    await deps.providers.enableAllProvidersForAgent(created.agentId, created.tenantId);
  } catch (error) {
    // A committed agent with zero enabled providers is unroutable — roll
    // back rather than leave a broken key behind. If the rollback itself
    // fails the agent survives, so still drop the caches that may have
    // captured it before rethrowing the original error.
    await deps.lifecycle.deleteAgent(created.tenantId, slug).catch(() => undefined);
    await caches.invalidate(created.tenantId);
    await caches.invalidateAutofixStatus(created.tenantId);
    throw error;
  }
  await caches.invalidate(created.tenantId);
  await caches.invalidateAutofixStatus(created.tenantId);
  deps.eventBus.emit(created.tenantId, 'agent', operator.userId);
  return {
    agent: {
      id: created.agentId,
      name: slug,
      display_name: args.name.trim(),
      agent_category: args.agent_category ?? null,
      agent_platform: args.agent_platform ?? null,
      tags: created.tags,
    },
    apiKey: created.apiKey,
  };
}

/** The KeyChanges of an update call, every tag field checked with the shared rules first. */
function updateChanges(args: UpdateArgs): KeyChanges {
  if (args.tags !== undefined) assertValid(validateTags(args.tags));
  if (args.set_tags !== undefined) assertValid(validateTags(args.set_tags));
  for (const name of args.unset_tags ?? []) assertValid(validateTagName(name));
  const changes: KeyChanges = {};
  if (args.name !== undefined) {
    changes.rename = { name: keySlug(args.name), displayName: args.name.trim() };
  }
  if (args.agent_category !== undefined) changes.agent_category = args.agent_category;
  if (args.agent_platform !== undefined) changes.agent_platform = args.agent_platform;
  if (args.tags !== undefined) changes.tags = args.tags;
  if (args.set_tags !== undefined) changes.setTags = args.set_tags;
  if (args.unset_tags !== undefined) changes.unsetTags = args.unset_tags;
  return changes;
}

async function updateAgent(
  deps: McpToolDeps,
  operator: McpOperator,
  caches: AgentWriteCaches,
  args: UpdateArgs,
) {
  const changes = updateChanges(args);
  const found = await deps.lifecycle.findAgentInfo(operator.tenantId, args.agent);
  if (!found) throw new Error(`Key "${args.agent}" not found`);
  const name = changes.rename?.name ?? found.agent_name;
  const output: Record<string, unknown> = { updated: name };
  if (name !== found.agent_name) output['previous_name'] = found.agent_name;
  // One transaction, like PATCH /agents/:name: refused tags leave the name
  // and the platform as they were.
  if (Object.keys(changes).length > 0) {
    const saved = await deps.lifecycle.updateKey(operator.tenantId, args.agent, changes);
    if (tagFieldsSent(changes)) {
      Object.assign(output, { tags: saved.tags, tags_changed: saved.tagsChanged });
    }
  }
  await caches.invalidate(operator.tenantId);
  deps.eventBus.emit(operator.tenantId, 'agent', operator.userId);
  return output;
}

/** The two key write tools that take tags: create and update. */
export function registerAgentWriteTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
  caches: AgentWriteCaches,
): void {
  server.registerTool(
    'manifest_agent_create',
    {
      title: 'Create an agent',
      description:
        'Create a key (agent), with optional tags, and return its secret once. Store the secret immediately.',
      inputSchema: CREATE_SCHEMA,
    },
    async (args) => result(createAgent(deps, operator, caches, args)),
  );

  server.registerTool(
    'manifest_agent_update',
    {
      title: 'Update an agent',
      description:
        'Rename a key, change its category/platform, or change its tags. To add or change a tag use set_tags, ' +
        'to remove one use unset_tags: both leave the other tags as they are. tags replaces every tag of the key.',
      inputSchema: UPDATE_SCHEMA,
    },
    async (args) => result(updateAgent(deps, operator, caches, args)),
  );
}
