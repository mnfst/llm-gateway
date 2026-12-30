import { randomUUID } from 'crypto';
import { StringDecoder } from 'string_decoder';
import type { Response as ExpressResponse } from 'express';
import { WORKFLOW_REVIEW_HEADER } from 'manifest-shared';
import { readAnswerText, readStreamAnswerText } from '../workflow/workflow-answer';
import { blockedAnswerJson, blockedAnswerStream } from '../workflow/workflow-blocked-answer';
import { answerIsChecked } from '../workflow/workflow-answer-steps';
import type { HeldAnswer } from '../workflow/workflow-review.service';
import type { WithheldAnswer } from './proxy-message-recorder';
import type { ProxyApiMode } from './proxy-types';
import {
  asText,
  dropContentLength,
  isEventStream,
  restoreAnswer,
  taken,
  wholeAnswerRestorer,
  type End,
  type Write,
} from './workflow-response-writers';
import type { WorkflowExecution, WorkflowRuntimeService } from './workflow-runtime.service';

type Checker = Pick<WorkflowRuntimeService, 'finish' | 'checkAnswer' | 'keepForReview'>;

/** What a held answer needs to be kept for a person: its id, and the answer as it would go out. */
interface Review {
  id: string;
  apiMode: ProxyApiMode;
  answer: () => HeldAnswer;
}

/** Sent when the check of an answer itself breaks: the answer is not let out unchecked. */
const UNCHECKED_ANSWER = 'This answer could not be checked by a guardrail, so it was stopped.';
/** Error of a run whose answer could not be checked at all. */
const ANSWER_CHECK_FAILED = 'answer_check_failed';
/** Sent in place of a streamed answer longer than what is held for a check. */
export const ANSWER_TOO_LONG = 'This answer is too long to be checked, so it was stopped.';
/** Most characters of a stream held for a check. */
export const HELD_MAX_CHARS = 4_000_000;
/** While a stream is held the caller gets a comment now and then, or a proxy on the way closes the idle connection. */
export const HEARTBEAT_MS = 15_000;
const HEARTBEAT = ': checking the answer\n\n';

/** The id announced for a review stays only on an answer that is kept for one. */
function dropReviewHeader(res: ExpressResponse): void {
  if (!res.headersSent) res.removeHeader(WORKFLOW_REVIEW_HEADER);
}

/** Checks the answer, and keeps it when a step holds it for a person. */
async function checked(
  execution: WorkflowExecution,
  runtime: Checker,
  text: string,
  signal: AbortSignal,
  review: Review | null,
): Promise<{ blocked: string | null; held: boolean; kept: boolean }> {
  const blocked = await runtime.checkAnswer(execution, text, signal).catch(() => {
    // The check itself broke: the run and the request must say so, not read as an answer that went out.
    execution.walk.result.outcome = 'error';
    execution.walk.result.error = ANSWER_CHECK_FAILED;
    return UNCHECKED_ANSWER;
  });
  const held = blocked !== null && execution.walk.result.outcome === 'review';
  if (!held || review === null) return { blocked, held, kept: false };
  // Kept before the caller is told: the id it gets must lead somewhere.
  const kept = await runtime
    .keepForReview(execution, review.id, review.apiMode, review.answer())
    .catch(() => false);
  return { blocked, held, kept };
}

/** The verdict on an answer: the message to send instead, or null. No verdict: the caller is gone. */
async function verdictOn(
  res: ExpressResponse,
  execution: WorkflowExecution,
  runtime: Checker,
  text: string,
  signal: AbortSignal,
  review: Review | null,
): Promise<{ blocked: string | null } | null> {
  if (res.destroyed) return null;
  // An error of the provider, or a message of Manifest itself, is not an answer
  // of the model: it goes out as it is.
  if (res.statusCode >= 400 || execution.ownAnswer) {
    dropReviewHeader(res);
    return { blocked: null };
  }
  const { blocked, held, kept } = await checked(execution, runtime, text, signal, review);
  if (res.destroyed) return null;
  if (!kept) dropReviewHeader(res);
  const blockedBy = execution.walk.result.blocked?.nodeId;
  if (blocked !== null && blockedBy && !res.headersSent) {
    res.setHeader('X-Manifest-Workflow-Blocked-By', blockedBy);
    if (held) res.setHeader('X-Manifest-Workflow-Outcome', 'review');
  }
  return { blocked };
}

/** True when a step placed after the model can hold the answer for a person. */
function canHoldForReview(execution: WorkflowExecution): boolean {
  return execution.walk.after.some((node) => node.type === 'decision');
}

/**
 * Holds the answer back until the guardrails placed after the model have read
 * it, then sends it (with its values restored), or the guardrail's message
 * instead. A stream is collected whole first: the caller gets its events in
 * one go, which is the price of checking an answer before it leaves, and a
 * comment now and then while it waits. The checks stop when the caller goes
 * away. Returns how many placeholders were restored.
 */
function holdAnswer(
  res: ExpressResponse,
  execution: WorkflowExecution,
  runtime: Checker,
  apiMode: ProxyApiMode,
): () => number {
  const restorer = wholeAnswerRestorer(execution.walk, apiMode);
  const json = res.json.bind(res);
  const write = res.write.bind(res) as Write;
  const end = res.end.bind(res) as End;
  const decoder = new StringDecoder('utf8');
  const held: string[] = [];
  let heldChars = 0;
  /**
   * `checking`: the answer is whole, what the proxy still writes is ignored.
   * `released`: the verdict is in and the answer is going out. `closed`: the
   * caller has its answer, nothing more is written.
   */
  let state: 'open' | 'checking' | 'released' | 'closed' = 'open';
  const gone = new AbortController();
  let heartbeat: NodeJS.Timeout | undefined;
  res.once('close', () => {
    clearInterval(heartbeat);
    gone.abort();
  });

  // The id a held answer would be kept under is announced now: a stream sends
  // its headers before its answer is known. An answer in one piece drops the
  // header when it is not held; for a stream, `GET /v1/reviews/:id` tells.
  const reviewId = canHoldForReview(execution) && !res.headersSent ? randomUUID() : null;
  if (reviewId !== null) res.setHeader(WORKFLOW_REVIEW_HEADER, reviewId);
  const release = (
    text: string | null,
    answer: () => HeldAnswer,
    send: (blocked: string | null) => void,
  ): void => {
    state = 'checking';
    const review = reviewId === null ? null : { id: reviewId, apiMode, answer };
    if (text === null) dropReviewHeader(res);
    const verdict =
      text === null
        ? Promise.resolve({ blocked: ANSWER_TOO_LONG })
        : verdictOn(res, execution, runtime, text, gone.signal, review);
    execution.answered = verdict
      .then((said) => {
        clearInterval(heartbeat);
        if (!said) return;
        state = 'released';
        send(said.blocked);
      })
      // Nothing unchecked goes out: an answer that cannot be sent as it should is dropped.
      .catch(() => void (res.destroyed || res.destroy()));
  };
  const sendStream = (raw: string) => (blocked: string | null) => {
    dropContentLength(res);
    write(blocked === null ? restorer.stream(raw) : blockedAnswerStream(apiMode, blocked, {}));
    state = 'closed';
    end();
  };
  const heldStream = (raw: string) => (): HeldAnswer => ({
    format: 'stream',
    events: restorer.stream(raw, false),
  });
  const beat = (): void => {
    if (state !== 'released' && state !== 'closed' && !res.destroyed) write(HEARTBEAT);
  };

  res.json = ((body: unknown) => {
    if (state !== 'open') return res;
    const answer = (): HeldAnswer => ({ format: 'json', body: restorer.json(body, false) });
    release(readAnswerText(body, apiMode), answer, (blocked) => {
      json(blocked === null ? restorer.json(body) : blockedAnswerJson(body, apiMode, blocked));
    });
    return res;
  }) as ExpressResponse['json'];
  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (state === 'checking' || state === 'closed') return taken(rest);
    const text = state === 'released' || !isEventStream(res) ? null : asText(chunk, decoder);
    if (text === null) return write(chunk, ...rest);
    held.push(text);
    heldChars += text.length;
    heartbeat ??= setInterval(beat, HEARTBEAT_MS).unref();
    if (heldChars > HELD_MAX_CHARS) {
      held.length = 0;
      execution.walk.result.outcome = 'error';
      execution.walk.result.error = 'answer_too_long';
      release(null, heldStream(''), sendStream(''));
    }
    return taken(rest);
  }) as ExpressResponse['write'];
  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    if (state === 'checking' || state === 'closed') return res;
    if (state === 'released' || !isEventStream(res)) return end(chunk, ...rest);
    if (chunk !== undefined && chunk !== null) held.push(asText(chunk, decoder) ?? '');
    const raw = held.join('') + decoder.end();
    release(readStreamAnswerText(raw, apiMode), heldStream(raw), sendStream(raw));
    return res;
  }) as ExpressResponse['end'];
  return restorer.count;
}

/**
 * Ties a request's workflow to its response: the steps after the model run on
 * the answer as it is written, and the run is recorded once the response is
 * over, however it ended (answer, provider error, caller gone).
 */
export function attachWorkflowToResponse(
  res: ExpressResponse,
  execution: WorkflowExecution,
  runtime: Checker,
  apiMode: ProxyApiMode,
): void {
  const { result, vault, after } = execution.walk;
  const restores =
    result.outcome === 'model' &&
    after.some((node) => node.type === 'restore') &&
    vault.byPlaceholder.size > 0;
  let restored: () => number = () => 0;
  if (answerIsChecked(execution.walk)) restored = holdAnswer(res, execution, runtime, apiMode);
  else if (restores) restored = restoreAnswer(res, vault, apiMode);
  res.once('close', () => runtime.finish(execution, restored()));
}

/**
 * Waits until the steps placed after the model are done with a held answer.
 * Answers what the caller got in its place when one of them stopped it or held
 * it for a review, so the request is recorded as what it was.
 */
export async function withheldAnswer(
  execution: WorkflowExecution | undefined,
): Promise<WithheldAnswer | undefined> {
  if (!execution) return undefined;
  await execution.answered;
  const { outcome, blocked, error } = execution.walk.result;
  if (outcome === 'model') return undefined;
  if (outcome === 'error') {
    const errorMessage = error === ANSWER_CHECK_FAILED ? UNCHECKED_ANSWER : ANSWER_TOO_LONG;
    return { errorCode: 'M206', errorMessage };
  }
  return { errorCode: 'M205', errorMessage: blocked?.message ?? UNCHECKED_ANSWER };
}
