import { StringDecoder } from 'string_decoder';
import type { Response as ExpressResponse } from 'express';
import type { MaskVault } from 'manifest-shared';
import {
  createStreamRestoreFilter,
  restoreJson,
  type ResponseRestoreFilter,
} from '../workflow/workflow-response';
import type { ProxyApiMode } from './proxy-types';
import type { WorkflowExecution } from './workflow-runtime.service';

/**
 * How a workflow takes over what a response writes: the writers of the
 * response are wrapped for one request, and the masked values are put back.
 */
export type Write = (chunk: unknown, ...rest: unknown[]) => boolean;
export type End = (chunk?: unknown, ...rest: unknown[]) => ExpressResponse;

export function isEventStream(res: ExpressResponse): boolean {
  return String(res.getHeader('content-type') ?? '').includes('text/event-stream');
}

export function asText(chunk: unknown, decoder: StringDecoder): string | null {
  if (typeof chunk === 'string') return chunk;
  if (chunk instanceof Uint8Array) return decoder.write(Buffer.from(chunk));
  return null;
}

/** The callback a writer passed with its chunk, if any. */
export function callbackOf(rest: unknown[]): (() => void) | undefined {
  const last = rest[rest.length - 1];
  return typeof last === 'function' ? (last as () => void) : undefined;
}

/** A chunk that is kept for later was still taken: its writer is told so, as a real write would. */
export function taken(rest: unknown[]): true {
  const callback = callbackOf(rest);
  if (callback) queueMicrotask(callback);
  return true;
}

/** `res.send` announced the length of the text it was given, which is not what goes out. */
export function dropContentLength(res: ExpressResponse): void {
  if (!res.headersSent) res.removeHeader('Content-Length');
}

/**
 * Runs the Restore step on whatever this response writes from now on: a JSON
 * answer in one piece, or a stream of server-sent events. The writers of the
 * response are wrapped for this one request, so every way the proxy answers
 * (converted, passed through, an error) is covered without touching each of
 * them. Returns how many placeholders were restored.
 */
export function restoreAnswer(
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
    if (out === '') return taken(rest);
    const callback = callbackOf(rest);
    return callback ? write(out, callback) : write(out);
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

/** Puts the masked values back in an answer that is whole, when a Restore step asks for it. */
export function wholeAnswerRestorer(
  { vault, after }: WorkflowExecution['walk'],
  apiMode: ProxyApiMode,
) {
  const restores = after.some((node) => node.type === 'restore') && vault.byPlaceholder.size > 0;
  let restored = 0;
  return {
    /** `sent` false: the answer is not going out now, so its values do not count as restored. */
    json(body: unknown, sent = true): unknown {
      if (!restores || !body || typeof body !== 'object') return body;
      // A copy: what the gateway keeps of this answer (recording, usage) stays masked.
      const copy: unknown = structuredClone(body);
      const count = restoreJson(copy, vault);
      if (sent) restored += count;
      return copy;
    },
    stream(raw: string, sent = true): string {
      if (!restores) return raw;
      const filter = createStreamRestoreFilter(vault, apiMode);
      const out = filter.push(raw) + filter.flush();
      if (sent) restored += filter.count();
      return out;
    },
    count: () => restored,
  };
}
