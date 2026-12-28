import { normalizeProviderName } from 'manifest-shared';
import type { AvailableModel, CustomProviderData, RoutingProvider } from '../services/api.js';
import type { EnsureDefaultKeyResult } from '../services/api/agents.js';
import { PROVIDERS } from '../services/providers.js';

const MAX_FALLBACKS = 2;

/** A model the user starred in the embedded Playground (primary route pick). */
export interface PlaygroundModelSelection {
  model: string;
  provider: string;
  authType: string;
}

export interface OnboardingAgentSummary {
  agent_name: string;
  display_name?: string | null;
  agent_category?: string | null;
  agent_platform?: string | null;
  message_count?: number;
  has_successful_message?: boolean;
}

export interface OnboardingMessageSummary {
  status?: string | null;
  error_message?: string | null;
  provider?: string | null;
  model?: string | null;
  duration_ms?: number | null;
}

/**
 * The newest key whose setup is unfinished: agents are returned newest first.
 *
 * Only a successful request activates a key. `message_count` covers the last
 * 30 days and counts failed requests too (a failed test request is one), so it
 * answers neither way: every key is asked `hasSuccessfulRequest`, all at once,
 * unless the backend sends `has_successful_message`.
 */
export async function findResumableAgent(
  agents: OnboardingAgentSummary[],
  hasSuccessfulRequest: (agentName: string) => Promise<boolean>,
): Promise<OnboardingAgentSummary | null> {
  const activated = await Promise.all(
    agents.map((agent) =>
      typeof agent.has_successful_message === 'boolean'
        ? agent.has_successful_message
        : hasSuccessfulRequest(agent.agent_name),
    ),
  );
  return agents.find((_, index) => !activated[index]) ?? null;
}

/** What the onboarding starts from: the key ensure-default just created, or a key to resume. */
export interface OnboardingStart {
  ensured: EnsureDefaultKeyResult;
  /** The newest unfinished key, when ensure-default created none. */
  candidate: OnboardingAgentSummary | null;
}

/**
 * Gives a new account its default key, or finds the key to resume. Any failed
 * call rejects, so the page shows an error with a retry instead of reading a
 * server error as "this account has no key to set up".
 */
export async function loadOnboardingStart(deps: {
  ensureDefaultKey: () => Promise<EnsureDefaultKeyResult>;
  listAgents: () => Promise<{ agents?: OnboardingAgentSummary[] }>;
  hasSuccessfulRequest: (agentName: string) => Promise<boolean>;
}): Promise<OnboardingStart> {
  const ensured = await deps.ensureDefaultKey();
  if (ensured.agent) return { ensured, candidate: null };
  const list = await deps.listAgents();
  const candidate = await findResumableAgent(list.agents ?? [], deps.hasSuccessfulRequest);
  return { ensured, candidate };
}

/**
 * Whether the local server of this tile (LM Studio, llama.cpp) is connected. It
 * is saved as a custom provider that carries the name of the tile, and turning
 * it off keeps that provider: only its connection says whether it is active.
 */
export function isLocalServerConnected(
  providerId: string,
  customProviders: Pick<CustomProviderData, 'id' | 'name'>[],
  connections: Pick<RoutingProvider, 'provider' | 'is_active'>[],
): boolean {
  const tile = PROVIDERS.find((p) => p.id === providerId && p.defaultLocalPort);
  if (!tile) return false;
  const name = normalizeProviderName(tile.name);
  return customProviders.some(
    (custom) =>
      normalizeProviderName(custom.name) === name &&
      connections.some((c) => c.provider === `custom:${custom.id}` && c.is_active),
  );
}

export function isSuccessfulAgentMessage(
  message: OnboardingMessageSummary | null | undefined,
): boolean {
  return message?.status === 'success' || message?.status === 'ok';
}

/** Best model per independent provider, ordered by quality — the routing proposal. */
export function proposeChain(
  models: AvailableModel[],
  preferred?: PlaygroundModelSelection | null,
): AvailableModel[] {
  const preferredModel = preferred
    ? models.find(
        (model) =>
          model.model_name === preferred.model &&
          model.provider.toLowerCase() === preferred.provider.toLowerCase() &&
          (model.auth_type ?? 'api_key') === preferred.authType,
      )
    : undefined;
  const bestByProvider = new Map<string, AvailableModel>();
  for (const m of models) {
    // A second credential for the same provider is useful, but it is not an
    // independent fallback. The reliability promise is about provider-level
    // redundancy, so select at most one model from each provider.
    const key = m.provider.toLowerCase();
    if (preferredModel && key === preferredModel.provider.toLowerCase()) continue;
    const current = bestByProvider.get(key);
    if (!current || m.quality_score > current.quality_score) bestByProvider.set(key, m);
  }
  const independent = [...bestByProvider.values()].sort(
    (a, b) => b.quality_score - a.quality_score,
  );
  return preferredModel
    ? [preferredModel, ...independent.slice(0, MAX_FALLBACKS)]
    : independent.slice(0, 1 + MAX_FALLBACKS);
}

/**
 * The sentence a failed request's stored error carries. Provider errors are
 * stored as the provider's JSON body ({ "error": { "message": … } }); the
 * waiting indicator shows its message, and any other text as it is.
 */
export function plainRequestError(errorMessage: string | null | undefined): string | null {
  if (!errorMessage) return null;
  try {
    const parsed: unknown = JSON.parse(errorMessage);
    if (parsed && typeof parsed === 'object') {
      const body = parsed as { error?: unknown; message?: unknown };
      const inner = body.error;
      if (inner && typeof inner === 'object') {
        const message = (inner as { message?: unknown }).message;
        if (typeof message === 'string' && message) return message;
      }
      if (typeof inner === 'string' && inner) return inner;
      if (typeof body.message === 'string' && body.message) return body.message;
    }
  } catch {
    // Not JSON: the stored text is already a sentence.
  }
  return errorMessage;
}
