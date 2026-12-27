/**
 * The provider connection a tool call names: `connection`, or its former
 * alias (`label`, `key_label`) when `connection` is left out. Both are
 * trimmed, and a name that trims to nothing is refused rather than read as
 * "no connection", so an empty `connection` never silently overrides the
 * alias. Matching stays case-insensitive, as on the REST path (the unique
 * index is on LOWER(label)).
 */
export function connectionNameOf(
  connection: string | undefined,
  alias: string | undefined,
): string | undefined {
  const name = connection ?? alias;
  if (name === undefined) return undefined;
  const trimmed = name.trim();
  if (trimmed === '') {
    throw new Error('connection must not be empty: name a provider connection, or leave it out.');
  }
  return trimmed;
}

/** Whether a connection row carries `name`, compared like the REST path. */
export function isConnectionNamed(label: string | null | undefined, name: string): boolean {
  return (label ?? '').trim().toLowerCase() === name.toLowerCase();
}
