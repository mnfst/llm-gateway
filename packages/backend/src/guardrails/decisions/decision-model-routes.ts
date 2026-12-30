import type { DecisionProviderId } from 'manifest-shared';

/**
 * Which connection serves a model id on `POST /v1/decisions`. A model has a
 * bare id at its maker (`gpt-6-luna`) and a `maker/model` id at Vercel AI
 * Gateway (`openai/gpt-6-luna-decisions`); both are accepted and translated
 * for the service that gets the call.
 */
interface ModelFamily {
  /** The maker's own service. */
  provider: DecisionProviderId;
  /** The bare id of a model of the family, from either form; null for another model. */
  bare(id: string): string | null;
  /** The id Vercel AI Gateway gives a bare id. */
  vercel(bare: string): string;
}

const firstGroup = (pattern: RegExp, id: string): string | null => pattern.exec(id)?.[1] ?? null;

const MODEL_FAMILIES: readonly ModelFamily[] = [
  {
    provider: 'openai_decisions',
    bare: (id) =>
      id === 'gpt-6-luna' || id === 'openai/gpt-6-luna-decisions' ? 'gpt-6-luna' : null,
    vercel: () => 'openai/gpt-6-luna-decisions',
  },
  {
    provider: 'gemini_decisions',
    bare: (id) => firstGroup(/^(?:google\/)?(gemini-decision-.+)$/, id),
    vercel: (bare) => `google/${bare}`,
  },
  {
    provider: 'typesafe_jev',
    bare: (id) =>
      id === 'typesafe-ai/jev' ? 'jev-latest' : firstGroup(/^(?:typesafe-ai\/)?(jev-.+)$/, id),
    vercel: (bare) => (bare === 'jev-latest' ? 'typesafe-ai/jev' : `typesafe-ai/${bare}`),
  },
];

/** The id a maker's own service is sent for a requested id; null when it does not serve it. */
export function directModelId(provider: DecisionProviderId, id: string): string | null {
  const family = MODEL_FAMILIES.find((candidate) => candidate.provider === provider);
  return family?.bare(id) ?? null;
}

/** The id Vercel AI Gateway is sent: a known bare id is translated, any other id is passed on. */
export function vercelModelId(id: string): string {
  if (id.includes('/')) return id;
  for (const family of MODEL_FAMILIES) {
    const bare = family.bare(id);
    if (bare !== null) return family.vercel(bare);
  }
  return id;
}

export interface DecisionRouteCandidate {
  provider: DecisionProviderId;
  settings: Record<string, string> | null;
}

export interface DecisionRoute<T> {
  connection: T;
  /** The model id to send to that connection. */
  model: string;
}

/**
 * The connection that serves a model id, among the tenant's decision
 * connections given oldest first:
 *  1. the maker's own service;
 *  2. a compatible endpoint whose own model is that id;
 *  3. Vercel AI Gateway, which serves the models of every maker;
 *  4. any compatible endpoint.
 */
export function resolveDecisionRoute<T extends DecisionRouteCandidate>(
  modelId: string,
  connections: readonly T[],
): DecisionRoute<T> | null {
  for (const connection of connections) {
    const model = directModelId(connection.provider, modelId);
    if (model !== null) return { connection, model };
  }
  const compatible = connections.filter(({ provider }) => provider === 'compatible_decisions');
  const own = compatible.find(({ settings }) => (settings?.model ?? '').trim() === modelId);
  if (own) return { connection: own, model: modelId };
  const vercel = connections.find(({ provider }) => provider === 'vercel_ai_gateway');
  if (vercel) return { connection: vercel, model: vercelModelId(modelId) };
  return compatible.length > 0 ? { connection: compatible[0], model: modelId } : null;
}
