import { CliIo, clientFromFlags, printJson } from '../context';
import { parseArgs } from '../args';

/**
 * Manifest's model catalog: which providers the install offers and which
 * models each connection lists. The gateway checks it every 15 minutes on its
 * own; these commands read that state, or (self-hosted) check for a new
 * version now.
 */
export async function catalogStatus(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 0 });
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', '/model-catalog/status'));
}

/** Self-hosted only (Cloud answers 404): fetch the catalog now instead of at the next poll. */
export async function catalogRefresh(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 0 });
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('POST', '/model-catalog/refresh'));
}
