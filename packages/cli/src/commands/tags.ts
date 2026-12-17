import { CliIo, clientFromFlags, printJson } from '../context';
import { parseArgs } from '../args';

/**
 * Every tag name of the workspace with its values: how many keys carry each
 * value and when a key was last given it, to the hour (GET /api/v1/tags).
 */
export async function tagsList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 0 });
  const { client } = clientFromFlags(io, args);
  const tags = await client.request('GET', '/tags');
  printJson(io, { tags });
}
