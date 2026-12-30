import { CliError } from './errors';

/**
 * The `<key>=<value>` values of a repeatable flag (`--setting model=x`), as one
 * object. The value is everything after the first "=", and may be empty.
 */
export function parsePairs(values: readonly string[], flag: string): Record<string, string> {
  const entries = values.map((raw): [string, string] => {
    const eq = raw.indexOf('=');
    if (eq <= 0) {
      throw new CliError('invalid_flag', `--${flag} expects <key>=<value>, got "${raw}"`);
    }
    return [raw.slice(0, eq), raw.slice(eq + 1)];
  });
  return Object.fromEntries(entries);
}
