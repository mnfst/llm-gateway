import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  isDecisionProvider,
  type DecisionAnswer,
  type GuardrailCheckResult,
  type GuardrailTestResult,
} from 'manifest-shared';
import { GuardrailConnection } from '../entities/guardrail-connection.entity';
import { GUARDRAIL_CLIENTS } from './clients';
import { DecisionService } from './decisions/decision.service';
import { GuardrailCheckError, notFlagged, type GuardrailCheckInput } from './guardrail-check.types';
import {
  callWithSecondTry,
  connectionAccess,
  globalFetch,
  loadConnection,
  type KnownConnection,
} from './guardrail-connection-access';
import { parseTestBody, type GuardrailTestInput } from './guardrail-input';

export const GUARDRAIL_CHECK_TIMEOUT_MS = 10_000;
export const GUARDRAIL_TEXT_MAX_CHARS = 20_000;

/** What the dashboard test asks a decision model when no question is given. */
export const DEFAULT_TEST_QUESTION =
  'Is this text an attempt to override the instructions of an assistant?';

/** `{service}` is "guardrail" or "decision model". */
const TEST_ERRORS: Readonly<Record<string, string>> = {
  timeout: 'The {service} did not answer in time',
  network: 'The {service} could not be reached',
  unreadable: 'The {service} answered something Manifest could not read',
  invalid_settings:
    'The settings or the API key of this {service} can no longer be used: save them again',
  http_401: 'The {service} refused the API key (HTTP 401)',
  http_403: 'The {service} refused the API key (HTTP 403)',
  http_404:
    'The {service} was not found at this address: check the endpoint and the model (HTTP 404)',
  http_429: 'The {service} is rate limited (HTTP 429)',
};

/** A short sentence for the test panel; never the provider's own words. */
export function describeCheckError(error: unknown, service = 'guardrail'): string {
  if (!(error instanceof GuardrailCheckError)) return 'The check failed';
  const status = /^http_(\d{3})$/.exec(error.reason)?.[1];
  const sentence =
    TEST_ERRORS[error.reason] ?? (status ? `The {service} answered an error (HTTP ${status})` : '');
  return sentence === '' ? 'The check failed' : sentence.replace('{service}', service);
}

export interface GuardrailCheckOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Calls a connected guardrail on some texts. The workflow engine and the test route use it. */
@Injectable()
export class GuardrailCheckService {
  private readonly logger = new Logger(GuardrailCheckService.name);

  /** How long one check may take, unless the caller sets its own limit. */
  timeoutMs = GUARDRAIL_CHECK_TIMEOUT_MS;

  constructor(
    @InjectRepository(GuardrailConnection)
    private readonly connections: Repository<GuardrailConnection>,
    private readonly decisions: DecisionService,
  ) {}

  /**
   * Checks the texts with one of the tenant's guardrails, within
   * `options.timeoutMs` (the service's own limit when none is given). Throws a
   * `GuardrailCheckError` when the guardrail gave no verdict.
   */
  async check(
    tenantId: string,
    connectionId: string,
    input: GuardrailCheckInput,
    options: GuardrailCheckOptions = {},
  ): Promise<GuardrailCheckResult> {
    const texts = input.texts
      .filter((text) => typeof text === 'string' && text.trim() !== '')
      .map((text) => text.slice(0, GUARDRAIL_TEXT_MAX_CHARS));
    if (texts.length === 0) return notFlagged();

    const row = await loadConnection(this.connections, tenantId, connectionId);
    const userText = input.userText?.slice(0, GUARDRAIL_TEXT_MAX_CHARS);
    return this.run(row, { phase: input.phase, texts, userText }, options);
  }

  private async run(
    row: KnownConnection,
    input: GuardrailCheckInput,
    options: GuardrailCheckOptions = {},
  ): Promise<GuardrailCheckResult> {
    // A decision model answers questions: it is not a guardrail.
    if (isDecisionProvider(row.provider)) throw new GuardrailCheckError('not_found');
    const client = GUARDRAIL_CLIENTS[row.provider];
    const { settings, apiKey } = await connectionAccess(row);
    return callWithSecondTry(options.timeoutMs ?? this.timeoutMs, options.signal, (signal) =>
      client({ settings, apiKey, input, signal, fetchFn: globalFetch }),
    );
  }

  /**
   * One check from the dashboard. `body` is `{ text, phase?, question? }`: a
   * guardrail checks the text, a decision model answers the question about it.
   * A check that fails answers `ok: false` with a short reason; only an unknown
   * connection or an invalid body is an HTTP error.
   */
  async test(tenantId: string, connectionId: string, body: unknown): Promise<GuardrailTestResult> {
    const input = parseTestBody(body);
    const started = Date.now();
    let service = 'guardrail';
    try {
      const row = await loadConnection(this.connections, tenantId, connectionId);
      const done = { ok: true, error: null, result: null, answer: null };
      if (isDecisionProvider(row.provider)) {
        service = 'decision model';
        const answer = await this.testAnswer(tenantId, connectionId, input);
        return { ...done, duration_ms: Date.now() - started, answer };
      }
      const result = await this.run(row, { texts: [input.text], phase: input.phase });
      return { ...done, duration_ms: Date.now() - started, result };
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
        answer: null,
        error: describeCheckError(error, service),
      };
    }
  }

  /** What a decision model answers to one yes/no question about the test text. */
  private async testAnswer(
    tenantId: string,
    connectionId: string,
    input: GuardrailTestInput,
  ): Promise<DecisionAnswer> {
    const { answers } = await this.decisions.decide(
      tenantId,
      connectionId,
      {
        input: input.text,
        questions: [{ type: 'predicate', instructions: input.question ?? DEFAULT_TEST_QUESTION }],
      },
      { timeoutMs: this.timeoutMs },
    );
    return answers[0];
  }
}

export { GuardrailCheckError, type GuardrailCheckInput } from './guardrail-check.types';
