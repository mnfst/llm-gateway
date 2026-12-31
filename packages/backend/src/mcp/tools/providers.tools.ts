import { IsNull } from 'typeorm';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  AUTH_TYPES,
  CUSTOM_PROVIDER_ALIAS_MAX_LENGTH,
  CUSTOM_PROVIDER_ALIAS_PATTERN,
  SHARED_PROVIDER_BY_ID_OR_ALIAS,
  SHARED_PROVIDERS,
  SUPPORTED_SUBSCRIPTION_PROVIDER_IDS,
  normalizeProviderName,
} from 'manifest-shared';
import { AgentEnabledProvider } from '../../entities/agent-enabled-provider.entity';
import { TenantProvider } from '../../entities/tenant-provider.entity';
import {
  CLOUD_LOCAL_PROVIDER_MESSAGE,
  isProviderAvailableForDeployment,
} from '../../common/utils/provider-availability';
import { displayRegion } from '../../common/utils/compatible-endpoint';
import { McpOperator, MCP_WRITE_SCOPE } from '../mcp-auth';
import { McpToolDeps } from '../tool-deps';
import { ok, result } from '../tool-result';
import { connectionNameOf, isConnectionNamed } from './connection-name';
import {
  AffectedRoute,
  findRoutesBrokenByDisabling,
  loadAgentConnections,
} from '../../routing/routing-core/connection-disable-impact';

/**
 * C16: a provider connection's name is `connection` in the MCP server, so it
 * cannot be read as one of a key's tags. The former parameter `label` stays in
 * the schema as an undescribed alias so existing clients keep working.
 */
const CONNECTION_DESCRIPTION = 'Name of the provider connection, for example Work.';
const connectionParam = () => z.string().min(1).optional().describe(CONNECTION_DESCRIPTION);

/**
 * Provider connection tools. Connections belong to the tenant; a new one is
 * enabled on the agent it was connected for (every agent with all_agents), and
 * that agent performs the discovery call. The catalog comes from
 * manifest-shared — the same registry the CLI and dashboard use — so "what can
 * I connect?" cannot drift between surfaces.
 */
/**
 * Model count per connection. A custom provider keeps its models on its own
 * row (entered by hand) and never fills the connection's discovery cache, so
 * its count comes from there instead of reading as an empty catalog.
 */
export async function modelCounter(
  deps: McpToolDeps,
  tenantId: string,
): Promise<(p: { provider: string; cached_models?: unknown[] | null }) => number> {
  const custom = new Map(
    (await deps.customProviders.list(tenantId)).map((c) => [
      `custom:${c.id}`,
      Array.isArray(c.models) ? c.models.length : 0,
    ]),
  );
  return (p) => custom.get(p.provider) ?? p.cached_models?.length ?? 0;
}

/** Providers this gateway has no code for, connected with a key as the model catalog says. */
function catalogOnlyProviders(deps: McpToolDeps) {
  return deps.providerCatalog
    .list()
    .providers.filter((p) => p.connections.some((c) => c.connect === 'compatible'))
    .map((p) => ({ id: p.id, displayName: p.name, authTypes: ['api_key'] }));
}

export function registerProviderTools(
  server: McpServer,
  deps: McpToolDeps,
  operator: McpOperator,
): void {
  server.registerTool(
    'manifest_provider_list',
    {
      title: 'List provider connections',
      description: 'List the workspace provider connections and their cached model counts.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      result(
        (async () => {
          const modelCount = await modelCounter(deps, operator.tenantId);
          return {
            connections: (await deps.providers.getProviders(operator.tenantId)).map((p) => ({
              id: p.id,
              provider: p.provider,
              auth_type: p.auth_type,
              label: p.label,
              region: displayRegion(p.region),
              is_active: p.is_active,
              key_prefix: p.key_prefix,
              cached_model_count: modelCount(p),
              models_fetched_at: p.models_fetched_at,
              connected_at: p.connected_at,
            })),
            custom_providers: (await deps.customProviders.list(operator.tenantId)).map((c) => ({
              id: c.id,
              name: c.name,
              alias: c.alias,
              base_url: c.base_url,
              model_count: Array.isArray(c.models) ? c.models.length : 0,
            })),
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_provider_catalog',
    {
      title: 'Provider catalog',
      description: 'List every connectable provider with its supported auth types.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      ok({
        providers: SHARED_PROVIDERS.map((p) => ({
          id: p.id,
          displayName: p.displayName,
          ...(p.aliases.length ? { aliases: [...p.aliases] } : {}),
          authTypes: [
            ...(p.localOnly ? ['local'] : []),
            ...(p.requiresApiKey ? ['api_key'] : []),
            ...(SUPPORTED_SUBSCRIPTION_PROVIDER_IDS.includes(p.id) ? ['subscription'] : []),
          ],
        })).concat(catalogOnlyProviders(deps)),
      }),
  );

  server.registerTool(
    'manifest_provider_custom_list',
    {
      title: 'List custom providers',
      description:
        'List the workspace custom providers (OpenAI- or Anthropic-compatible endpoints).',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      result(
        (async () => ({
          custom_providers: (await deps.customProviders.list(operator.tenantId)).map((c) => ({
            id: c.id,
            name: c.name,
            alias: c.alias,
            base_url: c.base_url,
          })),
        }))(),
      ),
  );

  server.registerTool(
    'manifest_provider_models_get',
    {
      title: 'See the models of a connection',
      description:
        'The models of one connection: `active` ones the account uses, `is_new` ones the provider added since the choice was made, and `all` when every model is used.',
      inputSchema: z.strictObject({
        connection_id: z.string().min(1).describe('From manifest_provider_list'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ connection_id }) =>
      result(
        (async () => {
          const read = await deps.modelSelection.read(operator.tenantId, connection_id);
          if (!read) throw new Error(`Connection not found: ${connection_id}`);
          return read;
        })(),
      ),
  );

  // Everything below connects, disconnects, or mutates provider access — a
  // read-only token must not see these tools.
  if (!operator.scopes.has(MCP_WRITE_SCOPE)) return;

  server.registerTool(
    'manifest_provider_connect',
    {
      title: 'Connect a provider',
      description:
        'Connect a provider and discover its models. Supply the credential via api_key. A new connection is enabled only on the given agent and the Playground; pass all_agents: true (or connect through the Playground agent) to enable it on every agent of the workspace.',
      inputSchema: z.object({
        provider: z.string().min(1),
        api_key: z.string().min(1).optional(),
        auth_type: z.enum(AUTH_TYPES).optional(),
        region: z.string().min(1).optional(),
        connection: z.string().max(50).optional().describe(CONNECTION_DESCRIPTION),
        label: z.string().max(50).optional(),
        models: z
          .array(z.string().min(1))
          .min(1)
          .optional()
          .describe('The models to use on a new connection, and no other. Every model by default.'),
        agent: z
          .string()
          .min(1)
          .describe('Agent the new connection is enabled on. It also performs discovery.'),
        all_agents: z
          .boolean()
          .optional()
          .describe('Enable a new connection on every agent instead of the given one only.'),
      }),
    },
    async ({
      provider,
      api_key,
      auth_type,
      region,
      connection,
      label,
      models,
      agent,
      all_agents,
    }) =>
      result(
        (async () => {
          const connectionName = connectionNameOf(connection, label);
          const resolved = await deps.resolveAgent.resolve(operator.tenantId, agent, {
            allowPlayground: true,
          });
          const normalized = provider.trim().toLowerCase();
          const known =
            SHARED_PROVIDER_BY_ID_OR_ALIAS.get(normalized) ??
            SHARED_PROVIDER_BY_ID_OR_ALIAS.get(normalizeProviderName(normalized));
          const id = known?.id ?? catalogOnlyProviders(deps).find((p) => p.id === normalized)?.id;
          if (!id) throw new Error(`Unknown provider: ${provider}`);
          if (!isProviderAvailableForDeployment(provider)) {
            throw new Error(CLOUD_LOCAL_PROVIDER_MESSAGE);
          }
          const upserted = await deps.providers.upsertProvider(
            resolved.id,
            resolved.tenant_id,
            // Persist the canonical id, not the alias the caller typed, or every
            // later lookup (refresh/disable) fails to find the connection.
            id,
            api_key,
            auth_type,
            region,
            connectionName,
            operator.userId,
            undefined,
            // The Playground is not an app: a connection made from it is tenant-level.
            {
              enableForAllAgents: all_agents === true || resolved.is_playground === true,
              models,
            },
          );
          let modelsDiscovered = true;
          let discoveryError: string | undefined;
          try {
            await deps.modelDiscovery.discoverModels(upserted.provider);
          } catch (error) {
            // The connection is already saved; discovery is retryable via refresh.
            modelsDiscovered = false;
            discoveryError = error instanceof Error ? error.message : String(error);
          }
          return {
            id: upserted.provider.id,
            provider: upserted.provider.provider,
            auth_type: upserted.provider.auth_type,
            is_new: upserted.isNew,
            label: upserted.provider.label,
            models_discovered: modelsDiscovered,
            ...(discoveryError ? { discovery_error: discoveryError } : {}),
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_provider_models_update',
    {
      title: 'Choose the models of a connection',
      description:
        'Turn models of one connection on or off for the whole account. Pass `models` for these and no other, `all: true` for every model with the ones the provider adds later, or `activate` / `deactivate` to change some. A change that leaves a key without a model its routing uses is refused with those uses: pass `replace_with` (a store id such as `openai/gpt-4o-mini`, or null for none) to replace them in the same change, or `without_replacement: true` to leave them. The `undo` of the answer goes to manifest_model_replace_undo.',
      inputSchema: z.strictObject({
        connection_id: z.string().min(1).describe('From manifest_provider_list'),
        models: z.array(z.string().min(1)).optional(),
        all: z.literal(true).optional(),
        activate: z.array(z.string().min(1)).optional(),
        deactivate: z.array(z.string().min(1)).optional(),
        replace_with: z.string().min(1).nullable().optional(),
        without_replacement: z.boolean().optional(),
      }),
    },
    async ({
      connection_id,
      models,
      all,
      activate,
      deactivate,
      replace_with,
      without_replacement,
    }) =>
      result(
        (async () => {
          const ways = [models, all, activate ?? deactivate].filter((way) => way !== undefined);
          if (ways.length !== 1) {
            throw new Error('Pass models, or all, or activate and deactivate.');
          }
          const replaced = await deps.modelSelection.apply(
            operator.tenantId,
            [{ connection_id, models: all ? null : models, activate, deactivate }],
            { replace_with, without_replacement },
            operator.userId,
          );
          return {
            ...(await deps.modelSelection.read(operator.tenantId, connection_id)),
            ...replaced,
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_provider_disconnect',
    {
      title: 'Disconnect a provider',
      description:
        'Remove a provider connection from the workspace. Its key is erased and its history stays, whatever the connection is. Name it with `connection` when the provider has several. A removal that leaves a key without a model its routing uses is refused with those uses: pass `replace_with` (a store id, or null for none) or `without_replacement: true`.',
      inputSchema: z.object({
        provider: z.string().min(1),
        auth_type: z.enum(AUTH_TYPES).optional(),
        connection: connectionParam(),
        label: z.string().min(1).optional(),
        agent: z.string().min(1).optional().describe('No longer needed: a removal is account-wide'),
        replace_with: z.string().min(1).nullable().optional(),
        without_replacement: z.boolean().optional(),
      }),
    },
    async ({ provider, auth_type, connection, label, replace_with, without_replacement }) =>
      result(
        (async () => {
          const name = connectionNameOf(connection, label);
          const rows = (
            await deps.tenantProviderRepo.find({
              where: { tenant_id: operator.tenantId, provider, removed_at: IsNull() },
            })
          ).filter((row) => !auth_type || row.auth_type === auth_type);
          if (rows.length === 0) throw new Error('Provider not found');
          const named = name
            ? rows.filter((row) => row.label.toLowerCase() === name.toLowerCase())
            : rows;
          if (named.length === 0) throw new Error('Provider key not found');
          if (named.length > 1) {
            throw new Error(
              `Name the connection: ${named.map((row) => `${row.label} (${row.auth_type})`).join(', ')}`,
            );
          }
          const replaced = await deps.connectionRemoval.remove(
            operator.tenantId,
            named[0].id,
            { replace_with, without_replacement },
            operator.userId,
          );
          return { ok: true, ...replaced };
        })(),
      ),
  );

  server.registerTool(
    'manifest_provider_refresh',
    {
      title: 'Refresh provider models',
      description:
        'Re-run model discovery. With a provider, refresh that connection; otherwise refresh every connection for the agent.',
      inputSchema: z.object({
        agent: z.string().min(1),
        provider: z.string().min(1).optional(),
        auth_type: z.enum(AUTH_TYPES).optional(),
      }),
    },
    async ({ agent, provider, auth_type }) =>
      result(
        (async () => {
          const resolved = await deps.resolveAgent.resolve(operator.tenantId, agent, {
            allowPlayground: true,
          });
          if (provider) {
            const refreshed = await deps.modelDiscovery.refreshProvider(
              resolved.tenant_id,
              provider,
              auth_type,
            );
            return { provider, ...refreshed };
          }
          await deps.modelDiscovery.discoverAllForAgent(resolved.tenant_id, { forceRefresh: true });
          const connections = await deps.providers.getProviders(resolved.tenant_id);
          const modelCount = await modelCounter(deps, resolved.tenant_id);
          return {
            connections: connections.map((p) => ({
              provider: p.provider,
              auth_type: p.auth_type,
              label: p.label,
              cached_model_count: modelCount(p),
            })),
          };
        })(),
      ),
  );

  server.registerTool(
    'manifest_provider_custom_add',
    {
      title: 'Register a custom provider',
      description:
        'Register a custom OpenAI- or Anthropic-compatible provider. Models are discovered from the endpoint when not supplied.',
      inputSchema: z.object({
        name: z.string().min(1).max(50),
        base_url: z.string().url(),
        alias: z
          .string()
          .trim()
          .toLowerCase()
          .max(CUSTOM_PROVIDER_ALIAS_MAX_LENGTH)
          .regex(CUSTOM_PROVIDER_ALIAS_PATTERN)
          .nullable()
          .optional(),
        api_kind: z.enum(['openai', 'anthropic']).optional(),
        api_key: z.string().min(1).optional(),
        models: z.array(z.string().min(1).max(100)).max(500).optional(),
      }),
    },
    async ({ name, base_url, alias, api_kind, api_key, models }) =>
      result(
        (async () => {
          const modelDtos =
            models && models.length > 0
              ? models.map((model_name) => ({ model_name }))
              : await deps.customProviders
                  .probeModels(base_url, api_key, api_kind ?? 'openai', name)
                  .then((probed) => probed.map((m) => ({ model_name: m.model_name })));
          if (modelDtos.length === 0) {
            throw new Error('No models found at the endpoint; pass models explicitly');
          }
          const created = await deps.customProviders.create(
            operator.tenantId,
            { name, alias, base_url, api_kind, apiKey: api_key, models: modelDtos },
            operator.userId,
          );
          return { id: created.id, name: created.name, alias: created.alias };
        })(),
      ),
  );

  server.registerTool(
    'manifest_provider_custom_remove',
    {
      title: 'Remove a custom provider',
      description: 'Delete a custom provider registration by name.',
      inputSchema: z.object({ name: z.string().min(1) }),
    },
    async ({ name }) =>
      result(
        (async () => {
          const match = (await deps.customProviders.list(operator.tenantId)).find(
            (c) => c.name === name || c.alias === name,
          );
          if (!match) throw new Error(`Custom provider "${name}" not found`);
          await deps.customProviders.remove(operator.tenantId, match.id, operator.userId);
          return { removed: true, name };
        })(),
      ),
  );

  server.registerTool(
    'manifest_agent_provider_enable',
    {
      title: 'Enable a provider for an agent',
      description: 'Grant one provider connection to a key.',
      inputSchema: z.object({
        agent: z.string().min(1),
        provider: z.string().min(1),
        auth_type: z.enum(AUTH_TYPES).optional(),
        connection: connectionParam(),
        label: z.string().min(1).optional(),
      }),
    },
    async ({ agent, provider, auth_type, connection, label }) =>
      result(
        setAgentProviderEnabled(
          deps,
          operator,
          agent,
          provider,
          auth_type,
          { connection, alias: label },
          true,
        ),
      ),
  );

  server.registerTool(
    'manifest_agent_provider_disable',
    {
      title: 'Disable a provider for an agent',
      description: 'Revoke one provider connection from a key.',
      inputSchema: z.object({
        agent: z.string().min(1),
        provider: z.string().min(1),
        auth_type: z.enum(AUTH_TYPES).optional(),
        connection: connectionParam(),
        label: z.string().min(1).optional(),
      }),
    },
    async ({ agent, provider, auth_type, connection, label }) =>
      result(
        setAgentProviderEnabled(
          deps,
          operator,
          agent,
          provider,
          auth_type,
          { connection, alias: label },
          false,
        ),
      ),
  );
}

async function setAgentProviderEnabled(
  deps: McpToolDeps,
  operator: McpOperator,
  agentName: string,
  provider: string,
  authType: ('api_key' | 'subscription' | 'local') | undefined,
  named: { connection?: string; alias?: string },
  enabled: boolean,
): Promise<unknown> {
  const connectionName = connectionNameOf(named.connection, named.alias);
  const agent = await deps.resolveAgent.resolve(operator.tenantId, agentName);
  const connections = await deps.providers.getProviders(agent.tenant_id);
  const connection = connections.find(
    (p) =>
      p.provider === provider &&
      (authType === undefined || p.auth_type === authType) &&
      (connectionName === undefined || isConnectionNamed(p.label, connectionName)),
  );
  if (!connection) {
    throw new Error(`No ${provider} connection matches the given auth type/connection`);
  }
  if (enabled) {
    await deps.agentEnabledProviderRepo
      .createQueryBuilder()
      .insert()
      .into(AgentEnabledProvider)
      .values({ agent_id: agent.id, tenant_provider_id: connection.id })
      .orIgnore()
      .execute();
  } else {
    // Disabling a connection that a route still points at would leave that
    // route unusable, so reject it exactly as the REST controller does.
    const affected = await findAffectedRoutes(deps, agent.id, connection);
    if (affected.length > 0) {
      throw new Error(
        "Can't disable provider while its models are assigned to this key's routing. Update routing first.",
      );
    }
    await deps.agentEnabledProviderRepo.delete({
      agent_id: agent.id,
      tenant_provider_id: connection.id,
    });
  }
  await deps.providers.recalculateTiers(agent.id, agent.tenant_id);
  return { ok: true, agent: agent.name, provider, enabled };
}

/**
 * Routes that would break if this connection were disabled on the agent. Same
 * rule as the REST disable endpoint (findRoutesBrokenByDisabling).
 */
async function findAffectedRoutes(
  deps: McpToolDeps,
  agentId: string,
  provider: TenantProvider,
): Promise<AffectedRoute[]> {
  const [connections, tiers, headerTiers, specificity] = await Promise.all([
    loadAgentConnections(
      deps.tenantProviderRepo,
      deps.agentEnabledProviderRepo,
      agentId,
      provider.tenant_id,
    ),
    deps.tiers.getTiers(agentId, provider.tenant_id),
    deps.headerTiers.list(agentId),
    deps.specificity.getAssignments(agentId),
  ]);
  return findRoutesBrokenByDisabling(provider, connections, { tiers, specificity, headerTiers });
}
