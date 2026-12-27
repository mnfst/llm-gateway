import { HttpStatus } from '@nestjs/common';
import type { ProviderAttemptRef } from './proxy-types';

/** Manifest-authored code for a 200 reply that carries no answer at all. */
export const NO_OUTPUT_ERROR_CODE = 'no_output';
export const NO_OUTPUT_ERROR_MESSAGE =
  'Upstream provider returned HTTP 200 with no output and no prompt tokens';
const CHOICELESS_ERROR_MESSAGE =
  'Upstream provider returned a Chat Completions response without choices';
const IN_BODY_ERROR_MESSAGE = 'Upstream provider returned an error inside an HTTP 200 response';

export interface ProviderBodyFailure {
  status: number;
  body: { error: Record<string, unknown> };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Errors that name a retryable condition without giving a numeric status. */
const STATUS_BY_ERROR_NAME = new Map<unknown, number>([
  ['rate_limit_error', HttpStatus.TOO_MANY_REQUESTS],
  ['rate_limit_exceeded', HttpStatus.TOO_MANY_REQUESTS],
  ['overloaded_error', 529],
]);

function isErrorStatus(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 400 && value <= 599;
}

function failure(message: string, code: string): ProviderBodyFailure {
  return {
    status: HttpStatus.BAD_GATEWAY,
    body: { error: { message, type: 'server_error', code } },
  };
}

/**
 * OpenRouter can commit a 200 before an upstream fails, then send the error in
 * the body. Keep the provider's error and give it the status it names.
 */
export function inBodyError(error: Record<string, unknown>): ProviderBodyFailure {
  const { code, message, status: statusField, type } = error;
  const named = [code, type].map((name) => STATUS_BY_ERROR_NAME.get(name));
  const status = [code, statusField, ...named].find(isErrorStatus) ?? HttpStatus.BAD_GATEWAY;
  return {
    status,
    body: {
      error: {
        ...error,
        message:
          typeof message === 'string' && message.length > 0 ? message : IN_BODY_ERROR_MESSAGE,
      },
    },
  };
}

/** Any field besides `role` with a value counts: text, tool calls, reasoning, audio... */
export function hasOutput(message: unknown): boolean {
  if (!isRecord(message)) return false;
  return Object.entries(message).some(([key, value]) => {
    if (key === 'role' || value == null) return false;
    if (typeof value === 'string' || Array.isArray(value)) return value.length > 0;
    return true;
  });
}

/**
 * A reply with no output is broken only when nothing says the model ran: a model
 * that read a prompt reports prompt tokens, and one that finished reports a
 * finish reason. A deliberate empty reply carries one of them and passes (#3128).
 * A content filter verdict is the provider's answer, whatever the usage says.
 */
function isNoOutputReply(choices: unknown[], usage: unknown): boolean {
  if (choices.some((choice) => !isRecord(choice) || hasOutput(choice.message))) return false;
  const finishReasons = choices.map((choice) => (choice as Record<string, unknown>).finish_reason);
  if (finishReasons.includes('content_filter')) return false;
  if (isRecord(usage) && typeof usage.prompt_tokens === 'number') {
    return usage.prompt_tokens === 0;
  }
  return finishReasons.every((reason) => reason == null);
}

/** The failure to report for a finished reply with no output, or null when it may pass. */
export function noOutputFailure(choices: unknown[], usage: unknown): ProviderBodyFailure | null {
  return isNoOutputReply(choices, usage)
    ? failure(NO_OUTPUT_ERROR_MESSAGE, NO_OUTPUT_ERROR_CODE)
    : null;
}

/**
 * Decides whether a non-streaming HTTP 200 Chat Completions body is a provider
 * failure. Returns null when the body passes through to the caller unchanged.
 */
export function qualifyChatCompletionBody(body: unknown): ProviderBodyFailure | null {
  if (!isRecord(body)) return null;
  if (!Array.isArray(body.choices)) return isRecord(body.error) ? inBodyError(body.error) : null;
  if (body.choices.length === 0) return failure(CHOICELESS_ERROR_MESSAGE, 'malformed_response');
  return noOutputFailure(body.choices, body.usage);
}

/**
 * Turns a broken HTTP 200 Chat Completions reply into an error response so the
 * fallback chain runs. The upstream body is recorded on the attempt first.
 */
export async function qualifyChatCompletionResponse(
  response: Response,
  attempt?: ProviderAttemptRef,
): Promise<Response> {
  if (response.status !== HttpStatus.OK) return response;

  let body: unknown;
  try {
    body = await response.clone().json();
  } catch {
    return response;
  }
  const rejected = qualifyChatCompletionBody(body);
  if (!rejected) return response;
  await attempt?.finishRecording?.({ type: 'json', body });

  return new Response(JSON.stringify(rejected.body), {
    status: rejected.status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The Manifest-authored no-output message, safe to show even for a 5xx. */
export function noOutputErrorMessage(rawBody: string): string | null {
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.error)) return null;
    return parsed.error.code === NO_OUTPUT_ERROR_CODE ? NO_OUTPUT_ERROR_MESSAGE : null;
  } catch {
    return null;
  }
}
