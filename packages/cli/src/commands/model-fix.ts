import type { ParsedArgs } from '../args';
import { CliError } from '../errors';

/** The flags that say what takes the place of a model a change takes away from a route. */
export const FIX_STRINGS = ['replace-with'] as const;
export const FIX_BOOLEANS = ['no-replacement'] as const;

/**
 * The server refuses a change that leaves a key without a model its routing
 * uses (409, with the uses). `--replace-with <store id>` replaces them in the
 * same change, `--replace-with none` or `--no-replacement` leaves them.
 */
export function fixBody(args: ParsedArgs): {
  replace_with?: string | null;
  without_replacement?: true;
} {
  const wanted = args.strings['replace-with'];
  const without = args.booleans['no-replacement'] === true;
  if (wanted !== undefined && without) {
    throw new CliError(
      'invalid_flag',
      'Pass --replace-with or --no-replacement, not both',
      '--replace-with none already leaves the routes without the model',
    );
  }
  if (without) return { without_replacement: true };
  if (wanted === undefined) return {};
  return { replace_with: wanted === 'none' ? null : wanted };
}
