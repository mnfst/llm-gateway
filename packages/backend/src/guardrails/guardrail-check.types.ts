import type { GuardrailCheckResult } from 'manifest-shared';

export interface GuardrailCheckInput {
  /** Texts to check, in conversation order. */
  texts: string[];
  phase: 'request' | 'response';
  /** For an answer: the last thing the user wrote, which model guardrails read as context. */
  userText?: string;
}

/**
 * Why a check could not answer: `timeout`, `http_<status>`, `unreadable`,
 * `not_found`, `network`, or `invalid_settings` (stored settings or key that
 * can no longer be used). The message never holds the provider's answer, the
 * key or the checked text.
 */
export class GuardrailCheckError extends Error {
  constructor(readonly reason: string) {
    super(`Guardrail check failed: ${reason}`);
    this.name = 'GuardrailCheckError';
  }
}

export type GuardrailFetch = (url: string, init: RequestInit) => Promise<Response>;

/** What a provider client gets: the connection, the texts and how to call out. */
export interface GuardrailClientArgs {
  settings: Record<string, string>;
  apiKey: string | null;
  input: GuardrailCheckInput;
  signal: AbortSignal;
  fetchFn: GuardrailFetch;
}

export type GuardrailClient = (args: GuardrailClientArgs) => Promise<GuardrailCheckResult>;

/** A fresh "nothing found" answer. */
export function notFlagged(): GuardrailCheckResult {
  return { flagged: false, categories: [], entities: [] };
}
