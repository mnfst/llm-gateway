import { ApiClient } from '../client';
import { CliError } from '../errors';
import { GUARDRAIL_SERVICE_CATALOG, GuardrailCatalogService } from '../guardrail-catalog.gen';

/** A connection as GET /api/v1/guardrails answers it. The API key never leaves the server. */
export interface GuardrailConnection {
  id: string;
  provider: string;
  name: string;
  settings: Record<string, string>;
  has_api_key: boolean;
  used_by: string[];
}

export function serviceOf(id: string): GuardrailCatalogService | undefined {
  return GUARDRAIL_SERVICE_CATALOG.find((service) => service.id === id);
}

/** A service that left the catalogue is listed with the guardrails. */
export function kindOf(provider: string): 'guardrail' | 'decision' {
  return serviceOf(provider)?.kind ?? 'guardrail';
}

export async function listConnections(client: ApiClient): Promise<GuardrailConnection[]> {
  const rows = await client.request('GET', '/guardrails');
  return (Array.isArray(rows) ? rows : []) as GuardrailConnection[];
}

/** The connection a command names: by its id, else by its name, whatever its case. */
export async function findConnection(client: ApiClient, ref: string): Promise<GuardrailConnection> {
  const connections = await listConnections(client);
  const name = ref.trim().toLowerCase();
  const found =
    connections.find((connection) => connection.id === ref) ??
    connections.find((connection) => connection.name.toLowerCase() === name);
  if (!found) {
    throw new CliError('not_found', `No connection "${ref}"`, 'See mnfst guardrail list', 404);
  }
  return found;
}

/**
 * Refuses a setting the service does not have: the server keeps the settings
 * it knows and drops the others, so a typo would go unnoticed.
 */
export function assertKnownSettings(provider: string, settings: Record<string, string>): void {
  const service = serviceOf(provider);
  if (!service) return;
  const known = service.fields.map((field) => field.key);
  const unknown = Object.keys(settings).find((key) => !known.includes(key));
  if (unknown === undefined) return;
  throw new CliError(
    'unknown_setting',
    `${service.name} has no setting "${unknown}"`,
    `Its settings: ${known.join(', ')}`,
  );
}
