import { type ParsedArgs, parseArgs, requirePositional } from '../args';
import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { FIX_BOOLEANS, FIX_STRINGS, fixBody } from './model-fix';
import { modelList, resolveProviderId } from './provider';

interface AllowedModel {
  provider: string;
  authType: string;
  model: string;
}

interface KeyModel extends AllowedModel {
  name: string;
  active: boolean;
}

interface KeyLimits {
  keys: { name: string; allowed: AllowedModel[] | null; routed: AllowedModel[] }[];
  models: KeyModel[];
}

const path = (agent: string) => `/agent-models?agent=${encodeURIComponent(agent)}`;

/** The models a key may use, and the ones its routing uses. */
export async function agentModelsGet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const agent = requirePositional(args, 0, '<agent>');
  printJson(io, await clientFromFlags(io, args).client.request('GET', path(agent)));
}

/** A provider by id or alias, or one only the install's model catalog knows, as the rows name it. */
function providerOf(models: KeyModel[], input: string): string {
  try {
    return resolveProviderId(input);
  } catch (error) {
    const needle = input.trim().toLowerCase();
    if (!models.some((row) => row.provider === needle)) throw error;
    return needle;
  }
}

/** The rows a list of model ids names: one id can be served by several providers. */
function pick(models: KeyModel[], args: ParsedArgs, flag: string): AllowedModel[] | undefined {
  const ids = modelList(args.strings[flag]);
  if (!ids) return undefined;
  const provider = args.strings['provider'] && providerOf(models, args.strings['provider']);
  const authType = args.strings['auth-type'];
  return ids.flatMap((id) => {
    const rows = models.filter(
      (row) =>
        row.model === id &&
        (!provider || row.provider === provider) &&
        (!authType || row.authType === authType),
    );
    if (rows.length === 0) {
      throw new CliError(
        'model_not_found',
        `No connection lists ${id}`,
        'Copy a model id from the "models" of mnfst agent models get <agent>',
      );
    }
    return rows.map(({ provider: from, authType: paid, model }) => ({
      provider: from,
      authType: paid,
      model,
    }));
  });
}

/** Limits a key (--models), removes its limit (--all) or changes part of it (--add, --remove). */
export async function agentModelsSet(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'models', 'add', 'remove', 'provider', 'auth-type', ...FIX_STRINGS],
    booleans: ['all', ...FIX_BOOLEANS],
    maxPositionals: 1,
  });
  const agent = requirePositional(args, 0, '<agent>');
  const all = args.booleans['all'] === true;
  const partial = args.strings['add'] !== undefined || args.strings['remove'] !== undefined;
  const ways = [all, args.strings['models'] !== undefined, partial].filter(Boolean).length;
  if (ways !== 1) {
    throw new CliError(
      'invalid_flag',
      'Say which models the key may use, in one way',
      'Pass --models <a,b> for these and no other, --all for no limit, or --add and --remove',
    );
  }
  const fix = fixBody(args);
  const { client } = clientFromFlags(io, args);
  const { models } = (await client.request('GET', path(agent))) as KeyLimits;
  const { changes, undo } = (await client.request('PATCH', '/agent-models', {
    body: {
      agents: [agent],
      ...(all ? { models: null } : { models: pick(models, args, 'models') }),
      add: pick(models, args, 'add'),
      remove: pick(models, args, 'remove'),
      ...fix,
    },
  })) as { changes: unknown[]; undo: unknown };
  const { keys } = (await client.request('GET', path(agent))) as KeyLimits;
  printJson(io, { ...keys[0], changes, undo });
}
