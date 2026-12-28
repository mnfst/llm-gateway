import * as fs from 'fs';
import { parseArgs, requirePositional } from '../args';
import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { slugifyAgentName } from '../slug';

/**
 * Replaces a model wherever the keys use it: routes, fallbacks, custom tiers,
 * and the requests that name it (POST /api/v1/models/replace). All or nothing.
 * Without --with, each use takes the model the server suggests for its key.
 */
export async function modelsReplace(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'with'],
    booleans: ['dry-run'],
    repeatables: ['agent', 'except'],
    maxPositionals: 1,
  });
  const model = requirePositional(args, 0, '<maker/model>');
  const wanted = args.strings['with'];
  const agents = (args.lists['agent'] ?? []).map(slugifyAgentName);
  const except = (args.lists['except'] ?? []).map(slugifyAgentName);
  const body = {
    model,
    ...(wanted !== undefined && { with: wanted === 'none' ? null : wanted }),
    ...(agents.length > 0 && { agents }),
    ...(except.length > 0 && { except }),
    dry_run: Boolean(args.booleans['dry-run']),
  };
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('POST', '/models/replace', { body }));
}

/** Puts back what a replacement changed, from its saved output (POST /api/v1/models/replace/undo). */
export async function modelsUndoReplace(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const file = requirePositional(args, 0, '<file>');
  let saved: { undo?: unknown; rules?: unknown };
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8')) as typeof saved;
  } catch {
    throw new CliError(
      'invalid_undo_file',
      `Cannot read ${file}`,
      'Save the output of mnfst models replace to a file, then pass that file',
    );
  }
  const undo = saved.rules ? saved : saved.undo;
  if (!undo) {
    throw new CliError(
      'invalid_undo_file',
      `${file} holds no undo`,
      'A dry run changes nothing, so it has nothing to undo',
    );
  }
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('POST', '/models/replace/undo', { body: undo }));
}
