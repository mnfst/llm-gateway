import { type ParsedArgs, parseArgs, requirePositional } from '../args';
import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { FIX_BOOLEANS, FIX_STRINGS, fixBody } from './model-fix';
import { CONNECTION_ALIAS, modelList, resolveConnection } from './provider';

const CONNECTION_FLAGS = ['url', 'auth-type', 'connection'];

async function connectionModelsPath(io: CliIo, args: ParsedArgs): Promise<string> {
  const connection = await resolveConnection(io, args, requirePositional(args, 0, '<provider>'));
  return `/providers/connections/${encodeURIComponent(connection.id)}/models`;
}

/** Which models of a connection the account uses, and which the provider added since. */
export async function providerModelsGet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: CONNECTION_FLAGS,
    aliases: CONNECTION_ALIAS,
    maxPositionals: 1,
  });
  const path = await connectionModelsPath(io, args);
  printJson(io, await clientFromFlags(io, args).client.request('GET', path));
}

/** Replaces the choice (--models, --all) or changes part of it (--add, --remove). */
export async function providerModelsSet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: [...CONNECTION_FLAGS, 'models', 'add', 'remove', ...FIX_STRINGS],
    aliases: CONNECTION_ALIAS,
    booleans: ['all', ...FIX_BOOLEANS],
    maxPositionals: 1,
  });
  const models = args.booleans['all'] ? null : modelList(args.strings['models']);
  const activate = modelList(args.strings['add']);
  const deactivate = modelList(args.strings['remove']);
  const whole = [args.booleans['all'], args.strings['models'] !== undefined].filter(Boolean).length;
  const partial = activate !== undefined || deactivate !== undefined;
  if (whole + Number(partial) !== 1) {
    throw new CliError(
      'invalid_flag',
      'Say which models to use, in one way',
      'Pass --models <a,b> for these and no other, --all for every model, or --add and --remove',
    );
  }
  const fix = fixBody(args);
  const path = await connectionModelsPath(io, args);
  const { client } = clientFromFlags(io, args);
  if (partial) {
    const connection_id = decodeURIComponent(path.split('/')[3]!);
    const { changes, undo } = (await client.request('PATCH', '/models/selection', {
      body: { changes: [{ connection_id, activate, deactivate }], ...fix },
    })) as { changes: unknown[]; undo: unknown };
    const read = (await client.request('GET', path)) as object;
    printJson(io, { ...read, changes, undo });
    return;
  }
  printJson(io, await client.request('PUT', path, { body: { models, ...fix } }));
}
