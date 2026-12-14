import { CliIo, clientFromFlags, printJson } from '../context';
import { parseArgs } from '../args';

/**
 * Every label name of the workspace with its values: how many keys carry each
 * value and when a request last carried it (GET /api/v1/labels).
 */
export async function labelsList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 0 });
  const { client } = clientFromFlags(io, args);
  const labels = await client.request('GET', '/labels');
  printJson(io, { labels });
}
