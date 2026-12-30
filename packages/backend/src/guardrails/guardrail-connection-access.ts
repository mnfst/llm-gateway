import type { Repository } from 'typeorm';
import { isGuardrailProviderId, type GuardrailProviderId } from 'manifest-shared';
import { decryptWithAny, getDecryptionSecrets } from '../common/utils/crypto.util';
import type { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { GuardrailCheckError, type GuardrailFetch } from './guardrail-check.types';
import { urlSettingsProblems } from './guardrail-input';

/** A stored connection whose service is still in the catalogue. */
export type KnownConnection = GuardrailConnection & { provider: GuardrailProviderId };

export function isKnownConnection(row: GuardrailConnection): row is KnownConnection {
  return isGuardrailProviderId(row.provider);
}

/** One connection of the tenant. Throws `not_found` for another tenant's, or a service that left. */
export async function loadConnection(
  connections: Repository<GuardrailConnection>,
  tenantId: string,
  connectionId: string,
): Promise<KnownConnection> {
  const row = await connections.findOne({ where: { id: connectionId, tenant_id: tenantId } });
  if (!row || !isKnownConnection(row)) throw new GuardrailCheckError('not_found');
  return row;
}

export interface ConnectionAccess {
  settings: Record<string, string>;
  apiKey: string | null;
}

/**
 * What a call to a connection needs: its settings and its decrypted key.
 * Throws `invalid_settings` when one of them can no longer be used.
 */
export async function connectionAccess(row: KnownConnection): Promise<ConnectionAccess> {
  const settings = row.settings ?? {};
  // The address was checked when it was saved; its DNS answer may have changed since.
  const urlProblems = await urlSettingsProblems(row.provider, settings);
  if (Object.keys(urlProblems).length > 0) throw new GuardrailCheckError('invalid_settings');
  if (!row.api_key_encrypted) return { settings, apiKey: null };
  try {
    const apiKey = decryptWithAny(row.api_key_encrypted, getDecryptionSecrets()).plaintext;
    return { settings, apiKey };
  } catch {
    throw new GuardrailCheckError('invalid_settings');
  }
}

/** The signal of one call: its own time limit, and the caller's signal when there is one. */
export function callSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * Failures a second try can get past: no answer in time, or a service that is
 * briefly away. A rate limit (429) is not one: asking again at once adds to it.
 */
const RETRYABLE_REASON = /^(timeout|network|http_(408|5\d\d))$/;
/**
 * A call that has not answered gets a second try beside it after this part of
 * the time limit, and never later than SECOND_TRY_LATEST_MS: a hosted model
 * that answers in under a second most of the time takes ten now and then.
 */
const SECOND_TRY_AFTER = 0.4;
export const SECOND_TRY_LATEST_MS = 2500;

/** How long a silent call waits for its second try. */
export function secondTryDelay(timeoutMs: number): number {
  return Math.min(timeoutMs * SECOND_TRY_AFTER, SECOND_TRY_LATEST_MS);
}

function isRetryable(error: unknown): boolean {
  return error instanceof GuardrailCheckError && RETRYABLE_REASON.test(error.reason);
}

/**
 * Calls a connected service within a time limit, with one second try: at
 * once when the first fails for a passing reason, and beside it when it is
 * still silent after part of the limit (a hosted model is sometimes slow to
 * start, and the same call sent again answers in its usual time). The first
 * answer wins, and the other call is dropped. Rejects with the first failure.
 * `beside: false` keeps the second try for a failure only: a check made of
 * many calls must not double them all.
 */
export function callWithSecondTry<T>(
  timeoutMs: number,
  signal: AbortSignal | undefined,
  call: (signal: AbortSignal) => Promise<T>,
  beside = true,
): Promise<T> {
  const settled = new AbortController();
  const limit = callSignal(timeoutMs, signal);
  const each = AbortSignal.any([limit, settled.signal]);
  return new Promise<T>((resolve, reject) => {
    let running = 0;
    let tries = 0;
    let failure: unknown;
    const finish = (settle: () => void): void => {
      if (settled.signal.aborted) return;
      clearTimeout(timer);
      settle();
      settled.abort();
    };
    const attempt = (): void => {
      if (tries === 2 || settled.signal.aborted) return;
      tries += 1;
      running += 1;
      call(each).then(
        (value) => finish(() => resolve(value)),
        (error: unknown) => {
          running -= 1;
          failure ??= error;
          if (isRetryable(error) && !limit.aborted) attempt();
          if (running === 0) finish(() => reject(failure));
        },
      );
    };
    const timer = beside ? setTimeout(attempt, secondTryDelay(timeoutMs)) : undefined;
    attempt();
  });
}

/** Global `fetch`, read at call time. */
export const globalFetch: GuardrailFetch = (url, init) => fetch(url, init);
