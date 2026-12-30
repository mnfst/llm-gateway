import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { ParsedArgs, parseArgs, requirePositional, requireString, requireYes } from '../args';
import { GUARDRAIL_CATEGORY_CATALOG, GUARDRAIL_SERVICE_CATALOG } from '../guardrail-catalog.gen';
import { parsePairs } from '../pairs';
import { readCredential } from '../secrets';
import {
  assertKnownSettings,
  findConnection,
  kindOf,
  listConnections,
  serviceOf,
} from './guardrail-connection';

const KINDS = ['guardrail', 'decision'];
const CREDENTIAL_FLAGS = { strings: ['credential-env'], booleans: ['credential-stdin'] };

function kindFlag(args: ParsedArgs): string | undefined {
  const kind = args.strings['kind'];
  if (kind !== undefined && !KINDS.includes(kind)) {
    throw new CliError('invalid_flag', '--kind must be "guardrail" or "decision"');
  }
  return kind;
}

/** The API key from stdin or an environment variable, never from argv. Undefined: none was given. */
async function credentialFlag(io: CliIo, args: ParsedArgs): Promise<string | undefined> {
  const stdin = Boolean(args.booleans['credential-stdin']);
  const env = args.strings['credential-env'];
  if (!stdin && !env) return undefined;
  return readCredential(io, stdin, env, 'API key');
}

/**
 * The guardrails and decision models the account connected, each with its
 * kind and the keys whose workflow calls it (used_by). GET /api/v1/guardrails.
 */
export async function guardrailList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url', 'kind'], maxPositionals: 0 });
  const kind = kindFlag(args);
  const { client } = clientFromFlags(io, args);
  const connections = (await listConnections(client))
    .map((connection) => ({ ...connection, kind: kindOf(connection.provider) }))
    .filter((connection) => kind === undefined || connection.kind === kind);
  printJson(io, { connections });
}

/** Every service that can be connected and the settings each needs. No network call. */
export async function guardrailCatalog(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['kind'], maxPositionals: 0 });
  const kind = kindFlag(args);
  printJson(io, {
    categories: GUARDRAIL_CATEGORY_CATALOG,
    services: GUARDRAIL_SERVICE_CATALOG.filter(
      (service) => kind === undefined || service.kind === kind,
    ),
  });
}

/** Connects a service of the catalogue. POST /api/v1/guardrails. */
export async function guardrailConnect(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'name', ...CREDENTIAL_FLAGS.strings],
    booleans: CREDENTIAL_FLAGS.booleans,
    repeatables: ['setting'],
    maxPositionals: 1,
  });
  const id = requirePositional(args, 0, '<service>');
  const service = serviceOf(id);
  if (!service) {
    throw new CliError(
      'unknown_service',
      `Unknown service: ${id}`,
      'Run mnfst guardrail catalog to list the guardrails and decision models',
    );
  }
  const name = requireString(args, 'name');
  const settings = parsePairs(args.lists['setting'] ?? [], 'setting');
  assertKnownSettings(service.id, settings);
  // A service that cannot be called without a key asks for one: prompted on a
  // terminal, an error that names the two flags in a script.
  const apiKey =
    service.apiKey === 'required'
      ? await readCredential(
          io,
          Boolean(args.booleans['credential-stdin']),
          args.strings['credential-env'],
          'API key',
        )
      : await credentialFlag(io, args);
  const { client } = clientFromFlags(io, args);
  const body = { provider: service.id, name, settings, ...(apiKey ? { api_key: apiKey } : {}) };
  printJson(io, await client.request('POST', '/guardrails', { body }));
}

/**
 * Renames a connection, changes some of its settings or replaces its API key.
 * The settings that are not named are kept; `--setting key=` removes one.
 */
export async function guardrailUpdate(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'name', ...CREDENTIAL_FLAGS.strings],
    booleans: [...CREDENTIAL_FLAGS.booleans, 'remove-credential'],
    repeatables: ['setting'],
    maxPositionals: 1,
  });
  const ref = requirePositional(args, 0, '<name-or-id>');
  const changes = parsePairs(args.lists['setting'] ?? [], 'setting');
  const removeKey = Boolean(args.booleans['remove-credential']);
  const newKey = await credentialFlag(io, args);
  if (removeKey && newKey !== undefined) {
    throw new CliError('invalid_flag', '--remove-credential cannot go with a new API key');
  }
  const name = args.strings['name'];
  const hasSettings = Object.keys(changes).length > 0;
  if (name === undefined && !hasSettings && !removeKey && newKey === undefined) {
    throw new CliError(
      'nothing_to_update',
      'Nothing to change',
      'Pass --name, --setting <key>=<value>, --credential-stdin, --credential-env or --remove-credential',
    );
  }
  const { client } = clientFromFlags(io, args);
  const current = await findConnection(client, ref);
  assertKnownSettings(current.provider, changes);
  const body = {
    ...(name !== undefined ? { name } : {}),
    ...(hasSettings ? { settings: { ...current.settings, ...changes } } : {}),
    ...(removeKey ? { api_key: null } : {}),
    ...(newKey !== undefined ? { api_key: newKey } : {}),
  };
  printJson(
    io,
    await client.request('PATCH', `/guardrails/${encodeURIComponent(current.id)}`, { body }),
  );
}

/** Deletes a connection. Refused by the server while a saved workflow calls it. */
export async function guardrailRemove(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], booleans: ['yes'], maxPositionals: 1 });
  const ref = requirePositional(args, 0, '<name-or-id>');
  const { client } = clientFromFlags(io, args);
  const current = await findConnection(client, ref);
  requireYes(args, `remove the connection "${current.name}"`);
  await client.request('DELETE', `/guardrails/${encodeURIComponent(current.id)}`);
  printJson(io, { ok: true, removed: { id: current.id, name: current.name } });
}

/**
 * Runs a guardrail on a text, or asks a decision model a question about it.
 * The service is called for real. Exit code 1 when the check could not run
 * (ok: false); a flagged text is a result, not a failure.
 */
export async function guardrailTest(io: CliIo, argv: string[]): Promise<number> {
  const args = parseArgs(argv, {
    strings: ['url', 'text', 'phase', 'question'],
    maxPositionals: 1,
  });
  const ref = requirePositional(args, 0, '<name-or-id>');
  const text = requireString(args, 'text');
  const phase = args.strings['phase'];
  if (phase !== undefined && phase !== 'request' && phase !== 'response') {
    throw new CliError('invalid_flag', '--phase must be "request" or "response"');
  }
  const question = args.strings['question'];
  const { client } = clientFromFlags(io, args);
  const current = await findConnection(client, ref);
  const body = {
    text,
    ...(phase !== undefined ? { phase } : {}),
    ...(question !== undefined ? { question } : {}),
  };
  const result = (await client.request(
    'POST',
    `/guardrails/${encodeURIComponent(current.id)}/test`,
    { body },
  )) as { ok?: boolean } | null;
  printJson(io, result);
  return result?.ok === false ? 1 : 0;
}
