import { PROVIDER_BY_ID_OR_ALIAS } from '../constants/providers';

/**
 * Where a provider without gateway code is reached: an OpenAI- or
 * Anthropic-compatible API at a base URL the model catalog gave.
 *
 * It is saved on the connection when the key is added, in the `region` column
 * that already says where a Bedrock, Qwen or Vertex connection points. The
 * connection then keeps working if the catalog drops the provider, and a saved
 * key is never sent to an address the catalog changed afterwards.
 */
export type CompatibleApiKind = 'openai' | 'anthropic';

export interface CompatibleEndpoint {
  kind: CompatibleApiKind;
  baseUrl: string;
}

const STORED = /^(openai|anthropic):(https:\/\/\S+)$/;

export function formatCompatibleEndpoint({ kind, baseUrl }: CompatibleEndpoint): string {
  return `${kind}:${baseUrl}`;
}

/** The endpoint a `region` column holds, or null when it holds something else. */
export function parseCompatibleEndpoint(region?: string | null): CompatibleEndpoint | null {
  const match = region ? STORED.exec(region) : null;
  return match ? { kind: match[1] as CompatibleApiKind, baseUrl: match[2]! } : null;
}

/** The region to show for a connection: a stored endpoint is not one. */
export function displayRegion(region?: string | null): string | null {
  return parseCompatibleEndpoint(region) ? null : (region ?? null);
}

/**
 * The endpoint a connection is reached at when this gateway has no code for its
 * provider. Null for the others, even when a release has since added that code.
 */
export function connectionEndpoint(
  provider: string,
  region?: string | null,
): CompatibleEndpoint | null {
  return PROVIDER_BY_ID_OR_ALIAS.has(provider.toLowerCase())
    ? null
    : parseCompatibleEndpoint(region);
}
