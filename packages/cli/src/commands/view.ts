import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { ParsedArgs, parseArgs, requirePositional } from '../args';

/** The dashboard lists whose columns can be arranged (LIST_VIEW_IDS in manifest-shared). */
export const VIEW_LISTS = ['keys', 'requests', 'models'] as const;

function requireList(args: ParsedArgs): string {
  const list = requirePositional(args, 0, 'list');
  if (!(VIEW_LISTS as readonly string[]).includes(list)) {
    throw new CliError(
      'invalid_list',
      `Unknown list: ${list}. Valid lists: ${VIEW_LISTS.join(', ')}`,
    );
  }
  return list;
}

/** One change to the columns of a list (PATCH /api/v1/list-views/:list). */
async function change(io: CliIo, args: ParsedArgs, body: Record<string, unknown>): Promise<void> {
  const list = requireList(args);
  const { client } = clientFromFlags(io, args);
  const column = requirePositional(args, 1, 'column');
  printJson(
    io,
    await client.request('PATCH', `/list-views/${list}`, { body: { ...body, column } }),
  );
}

/**
 * The columns a dashboard list shows, in order, and the ones it hides
 * (GET /api/v1/list-views/:list). Every tag name is a column unless hidden.
 */
export async function viewShow(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const list = requireList(args);
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', `/list-views/${list}`));
}

/** Removes a column from the list. A tag column goes; the tag stays on its keys. */
export async function viewHide(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 2 });
  await change(io, args, { action: 'hide' });
}

/** Brings a hidden column back. */
export async function viewUnhide(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 2 });
  await change(io, args, { action: 'show' });
}

/** Changes a heading; without a label, restores the default one. The tag keeps its name. */
export async function viewRename(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 3 });
  await change(io, args, { action: 'rename', label: args.positionals[2] ?? '' });
}

/** Moves a column before or after another one, or to one end of the list. */
export async function viewMove(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'before', 'after'],
    booleans: ['first', 'last'],
    maxPositionals: 2,
  });
  const before = args.strings['before'];
  const after = args.strings['after'];
  const position = args.booleans['first'] ? 'first' : args.booleans['last'] ? 'last' : undefined;
  const given = [before, after, args.booleans['first'], args.booleans['last']].filter(
    (value) => value !== undefined && value !== false,
  );
  if (given.length !== 1) {
    throw new CliError(
      'invalid_flag',
      'A move takes exactly one of --before <column>, --after <column>, --first and --last',
    );
  }
  const where = {
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(position !== undefined ? { position } : {}),
  };
  await change(io, args, { action: 'move', ...where });
}

/** Back to the default columns: every tag name shown. */
export async function viewReset(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const list = requireList(args);
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('DELETE', `/list-views/${list}`));
}
