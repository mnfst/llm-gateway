import { fetchJson, fetchMutate } from './core.js';

export type MinimaxOAuthRegion = 'global' | 'cn';

export interface KiroOAuthStartOptions {
  startUrl?: string;
  region?: string;
  /** Sign in again to this connection instead of adding one. */
  label?: string;
  /** The only models to use on the new connection. */
  models?: string[];
}

export interface MinimaxOAuthStartResponse {
  flowId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  pollIntervalMs: number;
}

export interface MinimaxOAuthPollResponse {
  status: 'pending' | 'success' | 'error';
  message?: string;
  pollIntervalMs?: number;
}

export function getOpenaiOAuthUrl(agentName: string, label?: string, models?: string[]) {
  return fetchJson<{ url: string }>(`/oauth/openai/authorize`, {
    agentName,
    label,
    models,
  });
}

export function getXaiOAuthUrl(agentName: string, label?: string, models?: string[]) {
  return fetchJson<{ url: string }>(`/oauth/xai/authorize`, {
    agentName,
    label,
    models,
  });
}

export function submitOpenaiOAuthCallback(code: string, state: string) {
  return fetchMutate<{ ok: boolean }>('/oauth/openai/callback', {
    method: 'POST',
    body: JSON.stringify({ code, state }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export function submitXaiOAuthCallback(code: string, state: string) {
  return fetchMutate<{ ok: boolean }>('/oauth/xai/callback', {
    method: 'POST',
    body: JSON.stringify({ code, state }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export function revokeOpenaiOAuth(agentName: string, label?: string) {
  const params = new URLSearchParams({ agentName });
  if (label) params.set('label', label);
  return fetchMutate<{ ok: boolean; notifications?: string[] }>(
    `/oauth/openai/revoke?${params.toString()}`,
    { method: 'POST' },
  );
}

export function revokeXaiOAuth(agentName: string, label?: string) {
  const params = new URLSearchParams({ agentName });
  if (label) params.set('label', label);
  return fetchMutate<{ ok: boolean; notifications?: string[] }>(
    `/oauth/xai/revoke?${params.toString()}`,
    { method: 'POST' },
  );
}

export function startMinimaxOAuth(
  agentName: string,
  region: MinimaxOAuthRegion = 'global',
  label?: string,
  models: string[] = [],
) {
  const params = new URLSearchParams({ agentName, region });
  if (label) params.set('label', label);
  for (const model of models) params.append('models', model);
  return fetchMutate<MinimaxOAuthStartResponse>(`/oauth/minimax/start?${params.toString()}`, {
    method: 'POST',
  });
}

export function pollMinimaxOAuth(flowId: string) {
  return fetchJson<MinimaxOAuthPollResponse>(`/oauth/minimax/poll`, {
    flowId,
  });
}

export function revokeMinimaxOAuth(agentName: string, label?: string) {
  const params = new URLSearchParams({ agentName });
  if (label) params.set('label', label);
  return fetchMutate<{ ok: boolean; notifications?: string[] }>(
    `/oauth/minimax/revoke?${params.toString()}`,
    { method: 'POST' },
  );
}

export function startKiroOAuth(agentName: string, options: KiroOAuthStartOptions = {}) {
  const params = new URLSearchParams({ agentName });
  const startUrl = options.startUrl?.trim();
  const region = options.region?.trim();
  if (startUrl) params.set('startUrl', startUrl);
  if (region) params.set('region', region);
  if (options.label) params.set('label', options.label);
  for (const model of options.models ?? []) params.append('models', model);
  return fetchMutate<MinimaxOAuthStartResponse>(`/oauth/kiro/start?${params.toString()}`, {
    method: 'POST',
  });
}

export function pollKiroOAuth(flowId: string) {
  return fetchJson<MinimaxOAuthPollResponse>(`/oauth/kiro/poll`, { flowId });
}

export function revokeKiroOAuth(agentName: string, label?: string) {
  const params = new URLSearchParams({ agentName });
  if (label) params.set('label', label);
  return fetchMutate<{ ok: boolean; notifications?: string[] }>(
    `/oauth/kiro/revoke?${params.toString()}`,
    { method: 'POST' },
  );
}

export interface AnthropicOAuthAuthorizeResponse {
  url: string;
  state: string;
}

export function startAnthropicOAuth(agentName: string) {
  return fetchMutate<AnthropicOAuthAuthorizeResponse>(
    `/oauth/anthropic/authorize?agentName=${encodeURIComponent(agentName)}`,
    { method: 'POST' },
  );
}

export function submitAnthropicOAuth(
  agentName: string,
  payload: string,
  state: string,
  label?: string,
  models?: string[],
) {
  return fetchMutate<{ ok: boolean }>(
    `/oauth/anthropic/exchange?agentName=${encodeURIComponent(agentName)}`,
    {
      method: 'POST',
      body: JSON.stringify({ code: payload, state, label, models }),
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

export function getAnthropicOAuthPending(agentName: string) {
  return fetchJson<{ state: string | null }>(`/oauth/anthropic/pending`, { agentName });
}

export function revokeAnthropicOAuth(agentName: string, label?: string) {
  const params = new URLSearchParams({ agentName });
  if (label) params.set('label', label);
  return fetchMutate<{ ok: boolean; notifications?: string[] }>(
    `/oauth/anthropic/revoke?${params.toString()}`,
    { method: 'POST' },
  );
}

export function getGeminiOAuthUrl(agentName: string, label?: string, models?: string[]) {
  return fetchJson<{ url: string }>(`/oauth/gemini/authorize`, {
    agentName,
    label,
    models,
  });
}

export function submitGeminiOAuthCallback(code: string, state: string) {
  return fetchMutate<{ ok: boolean }>('/oauth/gemini/callback', {
    method: 'POST',
    body: JSON.stringify({ code, state }),
    headers: { 'Content-Type': 'application/json' },
  });
}

export function revokeGeminiOAuth(agentName: string, label?: string) {
  const params = new URLSearchParams({ agentName });
  if (label) params.set('label', label);
  return fetchMutate<{ ok: boolean; notifications?: string[] }>(
    `/oauth/gemini/revoke?${params.toString()}`,
    { method: 'POST' },
  );
}

/**
 * Dispatch table for popup-OAuth providers. The detail view picks the
 * right getUrl/submitCallback/revoke triplet based on the provider id.
 */
export interface PopupOauthApi {
  getUrl: (agentName: string, label?: string, models?: string[]) => Promise<{ url: string }>;
  submitCallback: (code: string, state: string) => Promise<{ ok: boolean }>;
  revoke: (agentName: string, label?: string) => Promise<{ ok: boolean; notifications?: string[] }>;
}

const POPUP_OAUTH_PROVIDERS: Record<string, PopupOauthApi> = {
  openai: {
    getUrl: getOpenaiOAuthUrl,
    submitCallback: submitOpenaiOAuthCallback,
    revoke: revokeOpenaiOAuth,
  },
  gemini: {
    getUrl: getGeminiOAuthUrl,
    submitCallback: submitGeminiOAuthCallback,
    revoke: revokeGeminiOAuth,
  },
  xai: {
    getUrl: getXaiOAuthUrl,
    submitCallback: submitXaiOAuthCallback,
    revoke: revokeXaiOAuth,
  },
};

export function getPopupOauthApi(providerId: string): PopupOauthApi {
  const api = POPUP_OAUTH_PROVIDERS[providerId];
  if (!api) {
    throw new Error(`Provider "${providerId}" does not support popup OAuth`);
  }
  return api;
}

/**
 * Dispatch table for device-code providers. DeviceCodeDetailView picks the
 * right start/poll/revoke triplet by provider id. `hasRegion` gates the
 * MiniMax-only region selector — providers without it (e.g. Kiro) ignore the
 * region argument.
 */
export interface DeviceCodeApi {
  start: (
    agentName: string,
    options?: {
      region?: MinimaxOAuthRegion | string;
      startUrl?: string;
      label?: string;
      models?: string[];
    },
  ) => Promise<MinimaxOAuthStartResponse>;
  poll: (flowId: string) => Promise<MinimaxOAuthPollResponse>;
  revoke: (agentName: string, label?: string) => Promise<{ ok: boolean; notifications?: string[] }>;
  hasRegion: boolean;
}

const DEVICE_CODE_PROVIDERS: Record<string, DeviceCodeApi> = {
  minimax: {
    start: (agentName, options) =>
      startMinimaxOAuth(
        agentName,
        (options?.region as MinimaxOAuthRegion | undefined) ?? 'global',
        options?.label,
        options?.models,
      ),
    poll: pollMinimaxOAuth,
    revoke: revokeMinimaxOAuth,
    hasRegion: true,
  },
  kiro: {
    start: (agentName, options) => {
      const kiroOptions = {
        startUrl: options?.startUrl,
        region: typeof options?.region === 'string' ? options.region : undefined,
        ...(options?.label && { label: options.label }),
        ...(options?.models && { models: options.models }),
      };
      return startKiroOAuth(
        agentName,
        Object.values(kiroOptions).some(Boolean) ? kiroOptions : undefined,
      );
    },
    poll: pollKiroOAuth,
    revoke: revokeKiroOAuth,
    hasRegion: false,
  },
};

export function getDeviceCodeApi(providerId: string): DeviceCodeApi {
  const api = DEVICE_CODE_PROVIDERS[providerId];
  if (!api) {
    throw new Error(`Provider "${providerId}" does not support device-code OAuth`);
  }
  return api;
}
