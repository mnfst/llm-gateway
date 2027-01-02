import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { ParsedArgs, parseArgs, requirePositional, requireString, requireYes } from '../args';
import { readCredential } from '../secrets';
import { slugifyAgentName } from '../slug';

/**
 * The MCP servers connected to the workspace, whose tools each key gets at
 * /v1/mcp, what each agent may use, and the log of tool calls.
 */

/** Outcomes of a tool call (MCP_TOOL_CALL_STATUSES in manifest-shared). */
export const CALL_STATUSES = ['success', 'tool_error', 'failed', 'refused', 'cancelled'] as const;

const FIELD_FLAGS = {
  strings: ['url', 'name', 'endpoint', 'slug', 'credential-env'],
  repeatables: ['header-env'],
};

interface ServerRow {
  id: string;
  slug: string;
}

/** A URL can hold a secret in its query, and what the CLI prints ends up in transcripts. */
function maskUrl<T>(server: T): T {
  const { url } = server as { url?: unknown };
  if (typeof url !== 'string') return server;
  const parsed = new URL(url);
  for (const name of new Set(parsed.searchParams.keys())) parsed.searchParams.set(name, 'hidden');
  return { ...server, url: parsed.toString() };
}

/** A server is named by its id or its prefix, both unique in the workspace. */
async function resolveServer(io: CliIo, args: ParsedArgs, ref: string): Promise<ServerRow> {
  const { client } = clientFromFlags(io, args);
  const { servers } = (await client.request('GET', '/mcp-servers')) as { servers: ServerRow[] };
  const hit = servers.find(({ id, slug }) => id === ref || slug === ref);
  if (!hit) {
    throw new CliError('not_found', `No MCP server "${ref}"`, 'See mnfst mcp-server list', 404);
  }
  return hit;
}

/** `--header-env X-Api-Key=MY_VAR`: the value is read from the variable, never from argv. */
function readHeaders(io: CliIo, pairs: readonly string[]): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const pair of pairs) {
    const [name, variable, ...rest] = pair.split('=');
    if (!name || !variable || rest.length > 0) {
      throw new CliError(
        'invalid_flag',
        '--header-env takes <header>=<variable>, where <variable> is the name of an environment variable',
        'Secrets are never accepted as command-line arguments',
      );
    }
    const value = io.env[variable]?.trim();
    if (!value) {
      // The variable is not named: someone may have pasted the value itself.
      throw new CliError('credential_empty', `The variable given for header ${name} is not set`);
    }
    headers[name] = value;
  }
  return headers;
}

/** The credentials the flags give, or nothing when there is none. */
async function readAuth(io: CliIo, args: ParsedArgs): Promise<Record<string, unknown>> {
  const fromStdin = Boolean(args.booleans['credential-stdin']);
  const env = args.strings['credential-env'];
  const headers = args.lists['header-env'];
  const none = Boolean(args.booleans['no-credentials']);
  const hasToken = fromStdin || env !== undefined;
  if ([hasToken, headers !== undefined, none].filter(Boolean).length > 1) {
    throw new CliError(
      'invalid_flag',
      'Use one way to sign in: a bearer token (--credential-stdin or --credential-env), headers (--header-env) or none',
    );
  }
  if (hasToken) {
    return { auth_type: 'bearer', token: await readCredential(io, fromStdin, env, 'credential') };
  }
  if (headers) return { auth_type: 'headers', headers: readHeaders(io, headers) };
  return none ? { auth_type: 'none' } : {};
}

export async function mcpServerList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url', 'agent'], maxPositionals: 0 });
  const { client } = clientFromFlags(io, args);
  const agent =
    args.strings['agent'] !== undefined ? slugifyAgentName(args.strings['agent']) : undefined;
  const path = agent ? `/agents/${encodeURIComponent(agent)}/mcp-servers` : '/mcp-servers';
  const { servers } = (await client.request('GET', path)) as { servers: unknown[] };
  printJson(io, { ...(agent ? { agent } : {}), servers: servers.map(maskUrl) });
}

export async function mcpServerGet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const { id } = await resolveServer(io, args, requirePositional(args, 0, '<server>'));
  printJson(
    io,
    maskUrl(await clientFromFlags(io, args).client.request('GET', `/mcp-servers/${id}`)),
  );
}

/** Connects a server and reads its tools; `last_error` says when it did not answer. */
export async function mcpServerAdd(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    ...FIELD_FLAGS,
    booleans: ['credential-stdin'],
    maxPositionals: 0,
  });
  const body = {
    name: requireString(args, 'name'),
    url: requireString(args, 'endpoint'),
    ...(args.strings['slug'] !== undefined ? { slug: args.strings['slug'] } : {}),
    ...(await readAuth(io, args)),
  };
  const { client } = clientFromFlags(io, args);
  printJson(io, maskUrl(await client.request('POST', '/mcp-servers', { body })));
}

export async function mcpServerUpdate(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    ...FIELD_FLAGS,
    booleans: ['credential-stdin', 'no-credentials'],
    maxPositionals: 1,
  });
  const ref = requirePositional(args, 0, '<server>');
  const { name, endpoint, slug } = args.strings;
  const body = {
    ...(name !== undefined ? { name } : {}),
    ...(endpoint !== undefined ? { url: endpoint } : {}),
    ...(slug !== undefined ? { slug } : {}),
    ...(await readAuth(io, args)),
  };
  if (Object.keys(body).length === 0) {
    throw new CliError(
      'missing_flag',
      'Nothing to change',
      'Pass --name, --endpoint, --slug, --credential-stdin, --credential-env, --header-env or --no-credentials',
    );
  }
  const { id } = await resolveServer(io, args, ref);
  const { client } = clientFromFlags(io, args);
  printJson(io, maskUrl(await client.request('PATCH', `/mcp-servers/${id}`, { body })));
}

/** Reads the tools again, which also tests the connection. */
export async function mcpServerRefresh(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const { id } = await resolveServer(io, args, requirePositional(args, 0, '<server>'));
  const { client } = clientFromFlags(io, args);
  printJson(io, maskUrl(await client.request('POST', `/mcp-servers/${id}/refresh-tools`)));
}

export async function mcpServerDelete(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], booleans: ['yes'], maxPositionals: 1 });
  const ref = requirePositional(args, 0, '<server>');
  requireYes(args, `delete MCP server "${ref}" for every agent`);
  const { id } = await resolveServer(io, args, ref);
  const { client } = clientFromFlags(io, args);
  printJson(io, maskUrl(await client.request('DELETE', `/mcp-servers/${id}`)));
}

async function setAccess(
  io: CliIo,
  args: ParsedArgs,
  body: { enabled: boolean; allowed_tools?: string[] | null },
): Promise<void> {
  const agent = slugifyAgentName(requireString(args, 'agent'));
  const { id } = await resolveServer(io, args, requirePositional(args, 0, '<server>'));
  const { client } = clientFromFlags(io, args);
  const path = `/agents/${encodeURIComponent(agent)}/mcp-servers/${id}`;
  printJson(io, { agent, ...maskUrl((await client.request('PUT', path, { body })) as object) });
}

/** Without --tools or --all-tools, the agent keeps the tools it had (every tool at first). */
export async function mcpServerEnable(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'agent', 'tools'],
    booleans: ['all-tools'],
    maxPositionals: 1,
  });
  const given = args.strings['tools'];
  if (given !== undefined && args.booleans['all-tools']) {
    throw new CliError('invalid_flag', 'Pass either --tools or --all-tools');
  }
  const tools = given
    ?.split(',')
    .map((tool) => tool.trim())
    .filter(Boolean);
  if (tools?.length === 0) {
    throw new CliError('invalid_flag', '--tools needs at least one tool name');
  }
  await setAccess(io, args, {
    enabled: true,
    ...(tools ? { allowed_tools: tools } : {}),
    ...(args.booleans['all-tools'] ? { allowed_tools: null } : {}),
  });
}

export async function mcpServerDisable(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url', 'agent'], maxPositionals: 1 });
  await setAccess(io, args, { enabled: false });
}

/** One page of the log of tool calls, newest first. */
export async function mcpServerCalls(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'agent', 'server', 'status', 'limit', 'cursor'],
    maxPositionals: 0,
  });
  const { status, limit, cursor, server } = args.strings;
  if (status !== undefined && !(CALL_STATUSES as readonly string[]).includes(status)) {
    throw new CliError('invalid_flag', `--status must be one of: ${CALL_STATUSES.join(', ')}`);
  }
  if (limit !== undefined && !(/^\d+$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 100)) {
    throw new CliError('invalid_flag', '--limit must be an integer between 1 and 100');
  }
  const query = {
    agent_name:
      args.strings['agent'] !== undefined ? slugifyAgentName(args.strings['agent']) : undefined,
    server_id: server !== undefined ? (await resolveServer(io, args, server)).id : undefined,
    status,
    limit,
    cursor,
  };
  const { client } = clientFromFlags(io, args);
  const page = (await client.request('GET', '/mcp-tool-calls', { query })) as {
    items: unknown[];
    next_cursor: string | null;
  };
  printJson(io, { count: page.items.length, next_cursor: page.next_cursor, calls: page.items });
}
