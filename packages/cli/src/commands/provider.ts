import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { slugifyAgentName } from '../slug';
import { parseArgs, requirePositional, requireYes, warnRenamedFlags } from '../args';
import { readCredential } from '../secrets';
import { PROVIDER_CATALOG } from '../provider-catalog.gen';
import { subscriptionConnect, supportsSubscription } from './oauth-connect';
import { subscriptionConnectForAllAgents } from './subscription-all-agents';
import { FIX_BOOLEANS, FIX_STRINGS, fixBody } from './model-fix';

/** A comma-separated list of model ids. */
export function modelList(value: string | undefined): string[] | undefined {
  return value
    ?.split(',')
    .map((model) => model.trim())
    .filter(Boolean);
}

/**
 * C16: a provider connection's name is set with --connection. --label is its
 * former name, still accepted and announced once on stderr.
 */
export const CONNECTION_ALIAS = { label: 'connection' } as const;

interface CatalogOnlyProvider {
  id: string;
  displayName: string;
  authTypes: string[];
}

/**
 * Providers the install's model catalog adds to the ones this CLI knows; they
 * connect with an API key. Empty when signed out or when the install cannot say.
 */
async function catalogOnlyProviders(
  io: CliIo,
  args: ReturnType<typeof parseArgs>,
): Promise<CatalogOnlyProvider[]> {
  try {
    const { client } = clientFromFlags(io, args);
    const { providers } = (await client.request('GET', '/provider-catalog')) as {
      providers: Array<{ id: string; name: string; connections: Array<{ connect: string }> }>;
    };
    return providers
      .filter((p) => p.connections.some((c) => c.connect === 'compatible'))
      .map((p) => ({ id: p.id, displayName: p.name, authTypes: ['api_key'] }));
  } catch {
    return [];
  }
}

/**
 * Lists what the CLI can connect. Works signed out; signed in, it adds the
 * providers only the install's model catalog knows. Aliases stay internal
 * (they feed resolveProviderId); the output is id + displayName + authTypes.
 * Subscription is only advertised when the CLI can actually drive that
 * provider's sign-in, so the catalog never promises a mode `connect` rejects.
 */
export async function providerCatalog(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 0 });
  const providers = PROVIDER_CATALOG.map(({ id, displayName, authTypes }) => ({
    id,
    displayName,
    authTypes: authTypes.filter((t) => t !== 'subscription' || supportsSubscription(id)),
  })).filter((p) => p.authTypes.length > 0);
  printJson(io, { providers: [...providers, ...(await catalogOnlyProviders(io, args))] });
}

/**
 * Resolve a --provider value to its canonical id, accepting aliases
 * ("google" → gemini). Knows only the providers built into this CLI.
 */
export function resolveProviderId(input: string): string {
  const needle = input.trim().toLowerCase();
  const hit = PROVIDER_CATALOG.find((p) => p.id === needle || (p.aliases ?? []).includes(needle));
  if (!hit) {
    throw new CliError(
      'unknown_provider',
      `Unknown provider: ${input}`,
      'Run mnfst provider catalog to list connectable providers',
    );
  }
  return hit.id;
}

/** Same, and asks the install about an id this CLI does not know. */
export async function resolveOfferedProviderId(
  io: CliIo,
  args: ReturnType<typeof parseArgs>,
  input: string,
): Promise<string> {
  try {
    return resolveProviderId(input);
  } catch (error) {
    const needle = input.trim().toLowerCase();
    const hit = (await catalogOnlyProviders(io, args)).find((p) => p.id === needle);
    if (!hit) throw error;
    return hit.id;
  }
}

export async function providerList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url', 'agent'], maxPositionals: 0 });
  const { client } = clientFromFlags(io, args);
  const result = await client.request('GET', '/providers');
  if (!args.strings['agent']) {
    printJson(io, stripProviderNoise(result));
    return;
  }

  // Per-agent view: join the tenant connections with the agent's enabled set
  // (presence in agent_provider_access = enabled for that agent).
  const agent = slugifyAgentName(args.strings['agent']);
  const agentRes = (await client.request('GET', `/agents/${encodeURIComponent(agent)}`)) as {
    agent: unknown | null;
  };
  if (!agentRes.agent) {
    throw new CliError('not_found', `Agent "${agent}" not found`, 'See mnfst agent list', 404);
  }
  const enabledRes = (await client.request(
    'GET',
    `/agents/${encodeURIComponent(agent)}/enabled-providers`,
  )) as { enabled: string[] };
  printJson(io, {
    agent,
    ...(stripProviderNoise(result, new Set(enabledRes.enabled)) as Record<string, unknown>),
  });
}

/**
 * The providers endpoint carries dashboard-only fields: `model_counts` is the
 * global catalog census (not your connections), `models_fetched_at` and
 * `priority` render freshness/ordering chrome, `key_prefix` decorates the key
 * card. Kept: `cached_model_count` (0 = discovery found nothing, routing will
 * fail on that connection), `is_active`, and `display_name` when set (custom
 * providers have no other human name).
 */
function stripProviderNoise(result: unknown, enabledSet?: Set<string>): unknown {
  if (typeof result !== 'object' || result === null) return result;
  const record = { ...(result as Record<string, unknown>) };
  delete record['model_counts'];
  if (!Array.isArray(record['providers'])) return record;
  return {
    ...record,
    providers: record['providers'].map((provider) => {
      if (typeof provider !== 'object' || provider === null) return provider;
      const p = { ...(provider as Record<string, unknown>) };
      if (p['display_name'] === null) delete p['display_name'];
      // Redundant aggregate: it is the sum of the connections' cached_model_count.
      delete p['total_models'];
      if (Array.isArray(p['connections'])) {
        p['connections'] = p['connections'].map((conn) => {
          if (typeof conn !== 'object' || conn === null) return conn;
          const c = { ...(conn as Record<string, unknown>) };
          delete c['key_prefix'];
          delete c['priority'];
          delete c['models_fetched_at'];
          if (enabledSet && typeof c['id'] === 'string') {
            c['enabled'] = enabledSet.has(c['id']);
          }
          return c;
        });
      }
      return p;
    }),
  };
}

/**
 * Take the provider as a positional (`provider connect xai`), tolerating the
 * legacy --provider flag; giving both (or neither) is an error.
 */
async function providerFromArgs(io: CliIo, args: ReturnType<typeof parseArgs>): Promise<string> {
  const positional = args.positionals[0];
  const flagged = args.strings['provider'];
  if (positional && flagged) {
    throw new CliError(
      'invalid_flag',
      'Pass the provider once — positional or --provider, not both',
    );
  }
  const input = positional ?? flagged;
  if (!input) {
    throw new CliError(
      'missing_positional',
      'Usage: mnfst provider connect <provider>',
      'Run mnfst provider catalog to list connectable providers',
    );
  }
  return resolveOfferedProviderId(io, args, input);
}

/**
 * The agent a provider command runs through. The API path is agent-scoped for
 * model discovery; when --agent is omitted the CLI picks one and says which it
 * used. For `provider connect` the agent also decides access: a new connection
 * is enabled on --agent only, or on every agent when --agent is omitted.
 */
export async function resolveDiscoveryAgent(
  io: CliIo,
  args: ReturnType<typeof parseArgs>,
): Promise<string> {
  const explicit = args.strings['agent'];
  if (explicit) return slugifyAgentName(explicit);
  const { client } = clientFromFlags(io, args);
  const result = (await client.request('GET', '/agents')) as {
    agents?: Array<{ agent_name?: string }>;
  };
  const first = result?.agents?.find((a) => typeof a.agent_name === 'string');
  if (!first?.agent_name) {
    throw new CliError(
      'no_agents',
      'No agent exists yet — connecting a provider needs one for model discovery',
      'Run mnfst agent create --name <name> --platform <p> first',
    );
  }
  return first.agent_name;
}

/**
 * Pick the auth type. Explicit --auth-type wins (validated against the
 * catalog). Without it: a credential source implies api_key (a pasted key
 * cannot be anything else), local-only providers imply local, single-choice
 * providers need no flag — and a genuine multi-way choice is an ERROR, not a
 * prompt: this CLI is deterministic and agent-first.
 */
function resolveAuthType(
  args: ReturnType<typeof parseArgs>,
  providerId: string,
): string | undefined {
  const entry = PROVIDER_CATALOG.find((p) => p.id === providerId);
  const supported = entry?.authTypes ?? ['api_key'];
  const flagged = args.strings['auth-type'];
  if (flagged) {
    if (!supported.includes(flagged)) {
      throw new CliError(
        'invalid_auth_type',
        `${providerId} supports: ${supported.join(', ')}`,
        'Run mnfst provider catalog to see auth types per provider',
      );
    }
    return flagged;
  }
  const hasCredentialSource =
    Boolean(args.booleans['credential-stdin']) || Boolean(args.strings['credential-env']);
  if (hasCredentialSource && supported.includes('api_key')) return 'api_key';
  if (supported.length === 1) {
    return supported[0] === 'api_key' ? undefined : supported[0];
  }
  throw new CliError(
    'missing_auth_type',
    `--auth-type is required for ${providerId}. Supported: ${supported.join(', ')}`,
    'Run mnfst provider catalog to see auth types per provider',
  );
}

interface ConnectionRow {
  id?: string;
  label?: string;
}

interface ProviderGroup {
  provider?: string;
  auth_type?: string;
  display_name?: string;
  connections?: ConnectionRow[];
}

/**
 * Resolve a provider reference + optional filters to ONE tenant connection id.
 * Accepts catalog ids/aliases, raw `custom:<id>` keys, and custom-provider
 * display names. Zero matches list what exists; several demand a filter.
 */
export async function resolveConnection(
  io: CliIo,
  args: ReturnType<typeof parseArgs>,
  input: string,
): Promise<{ id: string; provider: string; label: string }> {
  let providerId: string | null = null;
  try {
    providerId = resolveProviderId(input);
  } catch {
    providerId = null; // maybe a custom provider — matched below
  }
  const { client } = clientFromFlags(io, args);
  const result = (await client.request('GET', '/providers')) as { providers?: unknown } | null;
  const groups = (Array.isArray(result?.providers) ? result.providers : []).filter(
    (g): g is ProviderGroup => typeof g === 'object' && g !== null,
  );
  const needle = input.trim().toLowerCase();
  const matchesGroup = (g: ProviderGroup) =>
    (providerId !== null && g.provider === providerId) ||
    g.provider === input ||
    (typeof g.display_name === 'string' && g.display_name.toLowerCase() === needle);

  const authType = args.strings['auth-type'];
  const connection = args.strings['connection'];
  const candidates = groups
    .filter(matchesGroup)
    .filter((g) => !authType || g.auth_type === authType)
    .flatMap((g) =>
      (g.connections ?? [])
        .filter((c): c is ConnectionRow => typeof c === 'object' && c !== null)
        .filter((c) => !connection || (c.label ?? '').toLowerCase() === connection.toLowerCase())
        .map((c) => ({
          id: c.id as string,
          provider: g.provider as string,
          label: c.label ?? '',
          auth_type: g.auth_type ?? '',
        })),
    )
    .filter((c) => typeof c.id === 'string');

  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) {
    throw new CliError(
      'not_found',
      `No connection matches "${input}"${authType ? ` (auth-type ${authType})` : ''}${connection ? ` (connection ${connection})` : ''}`,
      'See mnfst provider list',
      404,
    );
  }
  throw new CliError(
    'ambiguous',
    `"${input}" matches ${candidates.length} connections: ${candidates
      .map((c) => `${c.provider}/${c.auth_type}/${c.label}`)
      .join(', ')}`,
    'Disambiguate with --auth-type and/or --connection',
  );
}

/**
 * Opt a connection in/out for one agent. Lives under `agent provider` —
 * connections are tenant resources, but enabling is a property OF an agent,
 * so the agent is the first positional, like every agent-scoped command.
 */
export async function agentProviderEnable(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'auth-type', 'connection'],
    aliases: CONNECTION_ALIAS,
    maxPositionals: 2,
  });
  warnRenamedFlags(io, args);
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
  const input = requirePositional(args, 1, '<provider>');
  const conn = await resolveConnection(io, args, input);
  const { client } = clientFromFlags(io, args);
  await client.request(
    'PUT',
    `/agents/${encodeURIComponent(agent)}/enabled-providers/${encodeURIComponent(conn.id)}`,
  );
  printJson(io, { agent, enabled: true, provider: conn.provider, connection: conn.id });
}

export async function agentProviderDisable(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'auth-type', 'connection'],
    aliases: CONNECTION_ALIAS,
    booleans: ['yes'],
    maxPositionals: 2,
  });
  warnRenamedFlags(io, args);
  const agent = slugifyAgentName(requirePositional(args, 0, '<agent-name>'));
  const input = requirePositional(args, 1, '<provider>');
  requireYes(args, `disable "${input}" for agent "${agent}"`);
  const conn = await resolveConnection(io, args, input);
  const { client } = clientFromFlags(io, args);
  await client.request(
    'DELETE',
    `/agents/${encodeURIComponent(agent)}/enabled-providers/${encodeURIComponent(conn.id)}`,
  );
  printJson(io, { agent, enabled: false, provider: conn.provider, connection: conn.id });
}

export async function providerConnect(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: [
      'url',
      'provider',
      'agent',
      'credential-env',
      'connection',
      'region',
      'auth-type',
      'models',
    ],
    aliases: CONNECTION_ALIAS,
    booleans: ['credential-stdin'],
    maxPositionals: 1,
  });
  warnRenamedFlags(io, args);
  const provider = await providerFromArgs(io, args);
  // Without --agent the connect is tenant-level: enable the connection on
  // every agent. With --agent, only that agent gets it.
  if (args.strings['agent'] !== undefined && !args.strings['agent'].trim()) {
    throw new CliError(
      'invalid_flag',
      '--agent needs an agent name',
      'Omit --agent to enable the connection on every agent',
    );
  }
  const allAgents = args.strings['agent'] === undefined;
  const agent = await resolveDiscoveryAgent(io, args);
  const authType = resolveAuthType(args, provider);

  if (authType === 'subscription') {
    // The browser sign-in names the connection itself: a requested name would be lost.
    if (args.strings['connection']) {
      throw new CliError(
        'invalid_flag',
        '--connection cannot name a subscription connection: the browser sign-in names it',
        'Drop --connection, or rename the connection from the dashboard afterwards',
      );
    }
    if (args.strings['models']) {
      throw new CliError(
        'invalid_flag',
        '--models works with an API key, not with a browser sign-in',
        `Sign in first, then run mnfst provider models set ${provider} --models <a,b>`,
      );
    }
    const { client } = clientFromFlags(io, args);
    const connect = allAgents ? subscriptionConnectForAllAgents : subscriptionConnect;
    await connect(io, client, provider, agent, args.strings['region']);
    return;
  }

  // API-key providers need a credential; `local` (Ollama) does not.
  const credential =
    authType === 'local'
      ? undefined
      : await readCredential(
          io,
          Boolean(args.booleans['credential-stdin']),
          args.strings['credential-env'],
          'credential',
        );

  const { client } = clientFromFlags(io, args);
  const result = await client.request('POST', `/routing/${encodeURIComponent(agent)}/providers`, {
    body: {
      provider,
      ...(credential !== undefined ? { apiKey: credential } : {}),
      ...(authType ? { authType } : {}),
      // The REST field keeps its name (C16): only the CLI flag is "connection".
      ...(args.strings['connection'] ? { label: args.strings['connection'] } : {}),
      ...(args.strings['region'] ? { region: args.strings['region'] } : {}),
      ...(allAgents ? { enableForAllAgents: true } : {}),
      ...(args.strings['models'] ? { models: modelList(args.strings['models']) } : {}),
    },
  });
  printJson(
    io,
    typeof result === 'object' && result !== null
      ? { agent, all_agents: allAgents, ...(result as Record<string, unknown>) }
      : { agent, all_agents: allAgents, result },
  );
}

/** Per-connection model census — what `provider refresh` actually changed. */
function modelCounts(result: unknown): Array<Record<string, unknown>> {
  const raw = (result as { providers?: unknown } | null)?.providers;
  const groups = (Array.isArray(raw) ? raw : []).filter(
    (g): g is Record<string, unknown> => typeof g === 'object' && g !== null,
  );
  return groups.flatMap((g) =>
    (Array.isArray(g['connections']) ? (g['connections'] as unknown[]) : [])
      .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
      .map((c) => ({
        provider: g['provider'],
        auth_type: g['auth_type'],
        ...(c['label'] ? { label: c['label'] } : {}),
        is_active: c['is_active'],
        cached_model_count: c['cached_model_count'],
      })),
  );
}

/**
 * Re-run model discovery. Connections cache their model list at connect time,
 * so a provider that shipped a new model — or a connection that was hollow
 * while its credential was broken — needs this before routing can name it.
 * Discovery is tenant-wide; the agent in the path only performs the call.
 */
export async function providerRefresh(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'agent', 'auth-type', 'connection'],
    aliases: CONNECTION_ALIAS,
    maxPositionals: 1,
  });
  warnRenamedFlags(io, args);
  const input = args.positionals[0];
  if (args.strings['connection'] !== undefined && input === undefined) {
    throw new CliError(
      'missing_argument',
      '--connection needs a <provider>',
      'Run mnfst provider refresh <provider> --connection <name>',
    );
  }
  const provider = input !== undefined ? await resolveOfferedProviderId(io, args, input) : null;
  const agent = await resolveDiscoveryAgent(io, args);
  const { client } = clientFromFlags(io, args);

  // One named connection: refresh only that row. The per-provider route
  // refreshes every connection of the provider, which --connection narrows.
  const connection =
    input !== undefined && args.strings['connection'] !== undefined
      ? await resolveConnection(io, args, input)
      : null;

  const refreshed = await (connection !== null
    ? client.request(
        'POST',
        `/providers/connections/${encodeURIComponent(connection.id)}/refresh-models`,
      )
    : provider === null
      ? client.request('POST', `/routing/${encodeURIComponent(agent)}/refresh-models`)
      : client.request(
          'POST',
          `/routing/${encodeURIComponent(agent)}/providers/${encodeURIComponent(provider)}/refresh-models`,
          { query: { authType: args.strings['auth-type'] } },
        ));

  // Read back so the caller sees the outcome, not just an ack: a connection
  // still at 0 models after a refresh is a credential problem, not a stale one.
  const listed = await client.request('GET', '/providers');
  printJson(io, {
    agent,
    ...(provider !== null ? { provider } : {}),
    refresh: refreshed,
    connections: modelCounts(listed),
  });
}

export async function providerDisconnect(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'provider', 'agent', 'auth-type', 'connection', ...FIX_STRINGS],
    aliases: CONNECTION_ALIAS,
    booleans: ['yes', ...FIX_BOOLEANS],
    maxPositionals: 1,
  });
  warnRenamedFlags(io, args);
  const provider = await providerFromArgs(io, args);
  const fix = fixBody(args);
  requireYes(args, `disconnect provider "${provider}" (tenant-wide)`);
  // A removal is the same for every connection: its key is erased, its history
  // stays. --agent is still accepted, and no longer changes anything.
  const connection = await resolveConnection(io, args, provider);
  const { client } = clientFromFlags(io, args);
  const result = await client.request(
    'DELETE',
    `/providers/connections/${encodeURIComponent(connection.id)}`,
    { body: fix },
  );
  printJson(io, result);
}
