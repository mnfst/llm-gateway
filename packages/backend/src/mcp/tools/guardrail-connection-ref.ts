import { GUARDRAIL_PROVIDER_BY_ID, type GuardrailConnection } from 'manifest-shared';

/**
 * The connection a tool call names: by its id, else by its name. Names are
 * unique in an account whatever their case, so a name finds one connection.
 */
export function findGuardrailConnection(
  connections: readonly GuardrailConnection[],
  ref: string,
): GuardrailConnection {
  const wanted = ref.trim();
  const name = wanted.toLowerCase();
  const found =
    connections.find((connection) => connection.id === wanted) ??
    connections.find((connection) => connection.name.toLowerCase() === name);
  if (!found) {
    throw new Error(
      `No connection "${wanted}". manifest_guardrail_list answers the connections of the account.`,
    );
  }
  return found;
}

/**
 * Refuses a setting the service does not have: the service keeps the settings
 * it knows and drops the others, so a misspelt one would go unnoticed.
 */
export function assertKnownGuardrailSettings(
  provider: string,
  settings: Record<string, string> | undefined,
): void {
  const def = GUARDRAIL_PROVIDER_BY_ID[provider as keyof typeof GUARDRAIL_PROVIDER_BY_ID];
  if (!def || !settings) return;
  const known = def.fields.map((field) => field.key);
  const unknown = Object.keys(settings).find((key) => !known.includes(key));
  if (unknown === undefined) return;
  throw new Error(`${def.name} has no setting "${unknown}". Its settings: ${known.join(', ')}.`);
}
