import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { ParsedArgs, parseArgs, requirePositional } from '../args';

/** The dashboard pages whose layout can be arranged (PAGE_LAYOUT_IDS in manifest-shared). */
export const LAYOUT_PAGES = ['overview', 'key_overview', 'model_overview'] as const;

function requirePage(args: ParsedArgs): string {
  const page = requirePositional(args, 0, 'page');
  if (!(LAYOUT_PAGES as readonly string[]).includes(page)) {
    throw new CliError(
      'invalid_page',
      `Unknown page: ${page}. Valid pages: ${LAYOUT_PAGES.join(', ')}`,
    );
  }
  return page;
}

/** One change to the layout of a page (PATCH /api/v1/page-layouts/:page). */
async function change(io: CliIo, args: ParsedArgs, body: Record<string, unknown>): Promise<void> {
  const page = requirePage(args);
  const { client } = clientFromFlags(io, args);
  const block = requirePositional(args, 1, 'block');
  printJson(
    io,
    await client.request('PATCH', `/page-layouts/${page}`, { body: { ...body, block } }),
  );
}

/**
 * The blocks a dashboard page shows, in order, each with its width out of 12
 * columns, and the ones it hides (GET /api/v1/page-layouts/:page).
 */
export async function layoutShow(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const page = requirePage(args);
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', `/page-layouts/${page}`));
}

/** Removes a block from the page. It keeps its place and its width. */
export async function layoutHide(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 2 });
  await change(io, args, { action: 'hide' });
}

/** Brings a hidden block back. */
export async function layoutUnhide(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 2 });
  await change(io, args, { action: 'show' });
}

/** Moves a block before or after another one, or to one end of the page. */
export async function layoutMove(io: CliIo, argv: string[]): Promise<void> {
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
      'A move takes exactly one of --before <block>, --after <block>, --first and --last',
    );
  }
  const where = {
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(position !== undefined ? { position } : {}),
  };
  await change(io, args, { action: 'move', ...where });
}

/** Changes the width of a block: a whole number of columns out of 12. */
export async function layoutResize(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 3 });
  requirePage(args);
  requirePositional(args, 1, 'block');
  const span = requirePositional(args, 2, 'span');
  if (!/^\d+$/.test(span)) {
    throw new CliError(
      'invalid_argument',
      `The span is a whole number of columns out of 12, such as 6. Got: ${span}`,
    );
  }
  await change(io, args, { action: 'resize', span: Number(span) });
}

/** Back to the default layout: every block shown, in the default order. */
export async function layoutReset(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const page = requirePage(args);
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('DELETE', `/page-layouts/${page}`));
}
