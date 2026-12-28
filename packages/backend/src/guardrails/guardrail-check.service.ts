import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  isGuardrailProviderId,
  type GuardrailCheckResult,
  type GuardrailTestResult,
} from 'manifest-shared';
import { decryptWithAny, getDecryptionSecrets } from '../common/utils/crypto.util';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { GUARDRAIL_CLIENTS } from './clients';
import {
  GuardrailCheckError,
  notFlagged,
  type GuardrailCheckInput,
  type GuardrailFetch,
} from './guardrail-check.types';
import { parseTestBody, urlSettingsProblems } from './guardrail-input';

export const GUARDRAIL_CHECK_TIMEOUT_MS = 10_000;
export const GUARDRAIL_TEXT_MAX_CHARS = 20_000;

const TEST_ERRORS: Readonly<Record<string, string>> = {
  timeout: 'The guardrail did not answer in time',
  network: 'The guardrail could not be reached',
  unreadable: 'The guardrail answered something Manifest could not read',
  invalid_settings:
    'The settings or the API key of this guardrail can no longer be used: save them again',
  http_401: 'The guardrail refused the API key (HTTP 401)',
  http_403: 'The guardrail refused the API key (HTTP 403)',
  http_404:
    'The guardrail was not found at this address: check the endpoint and the model (HTTP 404)',
  http_429: 'The guardrail is rate limited (HTTP 429)',
};

/** A short sentence for the test panel; never the provider's own words. */
export function describeCheckError(error: unknown): string {
  if (!(error instanceof GuardrailCheckError)) return 'The check failed';
  const known = TEST_ERRORS[error.reason];
  if (known) return known;
  const status = /^http_(\d{3})$/.exec(error.reason)?.[1];
  return status ? `The guardrail answered an error (HTTP ${status})` : 'The check failed';
}

/** Calls a connected guardrail on some texts. The workflow engine and the test route use it. */
@Injectable()
export class GuardrailCheckService {
  private readonly logger = new Logger(GuardrailCheckService.name);

  /** How long one check may take, whatever the caller's own signal allows. */
  timeoutMs = GUARDRAIL_CHECK_TIMEOUT_MS;

  constructor(
    @InjectRepository(GuardrailConnection)
    private readonly connections: Repository<GuardrailConnection>,
  ) {}

  /**
   * Checks the texts with one of the tenant's guardrails. Throws a
   * `GuardrailCheckError` when the guardrail gave no verdict.
   */
  async check(
    tenantId: string,
    connectionId: string,
    input: GuardrailCheckInput,
    signal?: AbortSignal,
  ): Promise<GuardrailCheckResult> {
    const texts = input.texts
      .filter((text) => typeof text === 'string' && text.trim() !== '')
      .map((text) => text.slice(0, GUARDRAIL_TEXT_MAX_CHARS));
    if (texts.length === 0) return notFlagged();

    const row = await this.connections.findOne({
      where: { id: connectionId, tenant_id: tenantId },
    });
    if (!row || !isGuardrailProviderId(row.provider)) throw new GuardrailCheckError('not_found');
    const settings = row.settings ?? {};
    // The address was checked when it was saved; its DNS answer may have changed since.
    const urlProblems = await urlSettingsProblems(row.provider, settings);
    if (Object.keys(urlProblems).length > 0) throw new GuardrailCheckError('invalid_settings');

    const timeout = AbortSignal.timeout(this.timeoutMs);
    return GUARDRAIL_CLIENTS[row.provider]({
      settings,
      apiKey: this.apiKey(row),
      input: {
        phase: input.phase,
        texts,
        userText: input.userText?.slice(0, GUARDRAIL_TEXT_MAX_CHARS),
      },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      fetchFn: this.fetchFn,
    });
  }

  /**
   * One check from the dashboard. `body` is `{ text, phase? }`. A check that
   * fails answers `ok: false` with a short reason; only an unknown connection
   * or an invalid body is an HTTP error.
   */
  async test(tenantId: string, connectionId: string, body: unknown): Promise<GuardrailTestResult> {
    const { text, phase } = parseTestBody(body);
    const started = Date.now();
    try {
      const result = await this.check(tenantId, connectionId, { texts: [text], phase });
      return { ok: true, duration_ms: Date.now() - started, result, error: null };
    } catch (error) {
      if (error instanceof GuardrailCheckError && error.reason === 'not_found') {
        throw new NotFoundException('Guardrail not found');
      }
      if (!(error instanceof GuardrailCheckError)) {
        // The name only: a message could quote the text or the provider's answer.
        this.logger.warn(`Guardrail test failed unexpectedly: ${(error as Error).name}`);
      }
      return {
        ok: false,
        duration_ms: Date.now() - started,
        result: null,
        error: describeCheckError(error),
      };
    }
  }

  /** Global `fetch`, read at call time. */
  private readonly fetchFn: GuardrailFetch = (url, init) => fetch(url, init);

  private apiKey(row: GuardrailConnection): string | null {
    if (!row.api_key_encrypted) return null;
    try {
      return decryptWithAny(row.api_key_encrypted, getDecryptionSecrets()).plaintext;
    } catch {
      throw new GuardrailCheckError('invalid_settings');
    }
  }
}

export { GuardrailCheckError, type GuardrailCheckInput } from './guardrail-check.types';
