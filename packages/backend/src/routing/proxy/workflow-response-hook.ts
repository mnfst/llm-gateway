import { StringDecoder } from 'string_decoder';
import type { Response as ExpressResponse } from 'express';
import type { MaskVault } from 'manifest-shared';
import {
  createStreamRestoreFilter,
  restoreJson,
  type ResponseRestoreFilter,
} from '../workflow/workflow-response';
import {
  blockedAnswerJson,
  blockedAnswerStream,
  readAnswerText,
  readStreamAnswerText,
} from '../workflow/workflow-answer';
import { answerIsChecked } from '../workflow/workflow-answer-steps';
import type { ProxyApiMode } from './proxy-types';
import type { WorkflowExecution, WorkflowRuntimeService } from './workflow-runtime.service';

type Write = (chunk: unknown, ...rest: unknown[]) => boolean;
type End = (chunk?: unknown, ...rest: unknown[]) => ExpressResponse;

function isEventStream(res: ExpressResponse): boolean {
  return String(res.getHeader('content-type') ?? '').includes('text/event-stream');
}

function asText(chunk: unknown, decoder: StringDecoder): string | null {
  if (typeof chunk === 'string') return chunk;
  if (chunk instanceof Uint8Array) return decoder.write(Buffer.from(chunk));
  return null;
}

/** `res.send` announced the length of the text it was given, which is not what goes out. */
function dropContentLength(res: ExpressResponse): void {
  if (!res.headersSent) res.removeHeader('Content-Length');
}

/**
 * Runs the Restore step on whatever this response writes from now on: a JSON
 * answer in one piece, or a stream of server-sent events. Proof-of-concept
 * shortcut: the writers of the response are wrapped for this one request, so
 * every way the proxy answers (converted, passed through, an error) is covered
 * without touching each of them. Returns how many placeholders were restored.
 */
function restoreAnswer(
  res: ExpressResponse,
  vault: MaskVault,
  apiMode: ProxyApiMode,
): () => number {
  const json = res.json.bind(res);
  const write = res.write.bind(res) as Write;
  const end = res.end.bind(res) as End;
  const decoder = new StringDecoder('utf8');
  let filter: ResponseRestoreFilter | null = null;
  let whole = false;
  let inJson = 0;

  const feed = (chunk: unknown): string | null => {
    if (whole || !isEventStream(res)) return null;
    const text = asText(chunk, decoder);
    if (text === null) return null;
    filter ??= createStreamRestoreFilter(vault, apiMode);
    return filter.push(text);
  };

  res.json = ((body: unknown) => {
    whole = true;
    // A copy: what the gateway keeps of this answer (recording, usage) stays masked.
    const copy: unknown = body && typeof body === 'object' ? structuredClone(body) : body;
    inJson += restoreJson(copy, vault);
    return json(copy);
  }) as ExpressResponse['json'];

  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    const out = feed(chunk);
    if (out === null) return write(chunk, ...rest);
    // Nothing complete to send yet: the writer can go on.
    return out === '' ? true : write(out);
  }) as ExpressResponse['write'];

  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    if (whole || !isEventStream(res)) return end(chunk, ...rest);
    let out = chunk === undefined || chunk === null ? '' : (feed(chunk) ?? '');
    if (filter) out += filter.push(decoder.end()) + filter.flush();
    dropContentLength(res);
    if (out !== '') write(out);
    return end();
  }) as ExpressResponse['end'];

  return () => inJson + (filter?.count() ?? 0);
}

type Checker = Pick<WorkflowRuntimeService, 'finish' | 'checkAnswer'>;

/** Sent when the check of an answer itself breaks: the answer is not let out unchecked. */
const UNCHECKED_ANSWER = 'This answer could not be checked by a guardrail, so it was stopped.';

/** The verdict on an answer: the message to send instead, or null. No verdict: the caller is gone. */
async function verdictOn(
  res: ExpressResponse,
  execution: WorkflowExecution,
  runtime: Checker,
  text: string,
): Promise<{ blocked: string | null } | null> {
  if (res.destroyed) return null;
  // An error of the provider is not an answer of the model: it goes out as it is.
  if (res.statusCode >= 400) return { blocked: null };
  const blocked = await runtime.checkAnswer(execution, text).catch(() => UNCHECKED_ANSWER);
  if (res.destroyed) return null;
  const blockedBy = execution.walk.result.blocked?.nodeId;
  if (blocked !== null && blockedBy && !res.headersSent) {
    res.setHeader('X-Manifest-Workflow-Blocked-By', blockedBy);
    if (execution.walk.result.outcome === 'review') {
      res.setHeader('X-Manifest-Workflow-Outcome', 'review');
    }
  }
  return { blocked };
}

/** Puts the masked values back in an answer that is whole, when a Restore step asks for it. */
function wholeAnswerRestorer({ vault, after }: WorkflowExecution['walk'], apiMode: ProxyApiMode) {
  const restores = after.some((node) => node.type === 'restore') && vault.byPlaceholder.size > 0;
  let restored = 0;
  return {
    json(body: unknown): unknown {
      if (!restores || !body || typeof body !== 'object') return body;
      // A copy: what the gateway keeps of this answer (recording, usage) stays masked.
      const copy: unknown = structuredClone(body);
      restored += restoreJson(copy, vault);
      return copy;
    },
    stream(raw: string): string {
      if (!restores) return raw;
      const filter = createStreamRestoreFilter(vault, apiMode);
      const out = filter.push(raw) + filter.flush();
      restored += filter.count();
      return out;
    },
    count: () => restored,
  };
}

/**
 * Holds the answer back until the guardrails placed after the model have read
 * it, then sends it (with its values restored), or the guardrail's message
 * instead. A stream is collected whole first: the caller gets its events in
 * one go, which is the price of checking an answer before it leaves.
 * Returns how many placeholders were restored.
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
  /** Once the answer is whole, what the proxy still writes before the verdict is ignored. */
  let state: 'open' | 'checking' | 'released' = 'open';

  const release = async (text: string, send: (blocked: string | null) => void): Promise<void> => {
    state = 'checking';
    const verdict = await verdictOn(res, execution, runtime, text);
    if (!verdict) return;
    state = 'released';
    send(verdict.blocked);
  };
  res.json = ((body: unknown) => {
    if (state !== 'open') return res;
    void release(readAnswerText(body, apiMode), (blocked) => {
      json(blocked === null ? restorer.json(body) : blockedAnswerJson(body, apiMode, blocked));
    });
    return res;
  }) as ExpressResponse['json'];
  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (state === 'checking') return true;
    const text = state === 'released' || !isEventStream(res) ? null : asText(chunk, decoder);
    if (text === null) return write(chunk, ...rest);
    held.push(text);
    return true;
  }) as ExpressResponse['write'];
  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    if (state === 'checking') return res;
    if (state === 'released' || !isEventStream(res)) return end(chunk, ...rest);
    if (chunk !== undefined && chunk !== null) held.push(asText(chunk, decoder) ?? '');
    const raw = held.join('') + decoder.end();
    void release(readStreamAnswerText(raw, apiMode), (blocked) => {
      dropContentLength(res);
      write(blocked === null ? restorer.stream(raw) : blockedAnswerStream(apiMode, blocked, {}));
      end();
    });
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
