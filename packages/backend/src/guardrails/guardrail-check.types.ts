import type { GuardrailCheckResult } from 'manifest-shared';

/** Who wrote a text. */
export type GuardrailTextRole = 'system' | 'user' | 'assistant' | 'tool';

export interface GuardrailCheckInput {
  /** Texts to check, in conversation order. */
  texts: string[];
  /**
   * Who wrote each text, in the order of `texts`. Without it the texts of a
   * request are read as the user's and those of an answer as the model's.
   */
  roles?: GuardrailTextRole[];
  phase: 'request' | 'response';
  /** For an answer: the last thing the user wrote, which model guardrails read as context. */
  userText?: string;
}

/**
 * Why a check could not answer: `timeout`, `http_<status>`, `unreadable`,
 * `not_found`, `network`, `invalid_settings` (stored settings or key that
 * can no longer be used), `too_long` (more text than one check reads) or
 * `circuit_open` (the service failed several times in a row and is left alone
 * for a moment). The message never holds the provider's answer, the key or
 * the checked text.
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

/** Failures that pass by themselves: the service was away, slow or busy. */
const TRANSIENT_REASON = /^(timeout|network|circuit_open|http_(408|429|5\d\d))$/;

/**
 * Whether a failure says nothing about the request or the connection. Only
 * such a failure may let a request through unchecked: one the caller can
 * cause (a text too long, a text the service refuses) never does.
 */
export function isTransientReason(reason: string): boolean {
  return TRANSIENT_REASON.test(reason);
}
