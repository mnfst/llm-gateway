import { HttpStatus } from '@nestjs/common';
import type { ProviderBodyFailure } from './empty-completion-qualifier';
import { FirstEventInspector } from './stream-first-event';

/**
 * Stream warm-up: peek at the start of a streaming response before
 * committing it to the client.  If the provider returned HTTP 200 but the
 * stream stalls, dies, reports an error or ends before producing any output, we
 * can still fall back to another provider instead of sending the client a
 * truncated response.
 *
 * @see https://github.com/mnfst/llm-gateway/issues/1656
 */

export const DEFAULT_STREAM_WARMUP_MS = 15_000;

export function parseStreamWarmupMs(rawValue = process.env.STREAM_WARMUP_MS): number {
  const value = rawValue ?? '';
  if (!/^\d+$/.test(value)) {
    return DEFAULT_STREAM_WARMUP_MS;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_STREAM_WARMUP_MS;
}

export const STREAM_WARMUP_MS = parseStreamWarmupMs();

export interface WarmupSuccess {
  ok: true;
  /** A new ReadableStream that yields the buffered chunks first, then the rest. */
  stream: ReadableStream<Uint8Array>;
}

export interface WarmupFailure {
  ok: false;
  reason: 'timeout' | 'error' | 'empty' | 'provider_error';
  message: string;
  /** Set for `provider_error`: the error the provider sent, or its reply had no output. */
  failure?: ProviderBodyFailure;
}

export type WarmupResult = WarmupSuccess | WarmupFailure;

type Read = Promise<ReadableStreamReadResult<Uint8Array>>;
type Reader = ReadableStreamDefaultReader<Uint8Array>;

const TIMED_OUT = Symbol('timed out');

function release(reader: Reader): void {
  reader.cancel().catch(() => {});
  reader.releaseLock();
}

/** Replay the buffered chunks, then `pending` (a read already in flight), then the rest. */
function replay(
  reader: Reader,
  buffered: Uint8Array[],
  pending?: Read,
): ReadableStream<Uint8Array> {
  let inFlight = pending;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of buffered) controller.enqueue(chunk);
    },
    async pull(controller) {
      try {
        const next = inFlight ?? reader.read();
        inFlight = undefined;
        const { done, value } = await next;
        if (done) {
          controller.close();
          reader.releaseLock();
        } else if (value) {
          controller.enqueue(value);
        }
      } catch (err) {
        reader.releaseLock();
        controller.error(err);
      }
    },
    cancel() {
      release(reader);
    },
  });
}

/**
 * Read `source` until the provider answers or fails.  Return a new stream that
 * replays what was read followed by the remaining data, or a failure the
 * caller can fall back from: the stream stalled, errored, ended with no output,
 * or sent a provider error before any output.
 *
 * When `signal` fires, the caller left and the read is aborted. That is not a
 * provider failure, so the abort is thrown and the request ends as cancelled.
 *
 * Only a silent stream times out.  One that sent keep-alive comments or empty
 * chunks but no output within `timeoutMs` is alive, so it is passed on as is.
 */
export async function peekStream(
  source: ReadableStream<Uint8Array>,
  timeoutMs: number = STREAM_WARMUP_MS,
  signal?: AbortSignal,
): Promise<WarmupResult> {
  const reader = source.getReader();
  const inspector = new FirstEventInspector();
  const buffered: Uint8Array[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });

  try {
    for (;;) {
      const read = reader.read();
      const next = await Promise.race([read, deadline]);

      if (next === TIMED_OUT) {
        if (buffered.length > 0) return { ok: true, stream: replay(reader, buffered, read) };
        release(reader);
        return { ok: false, reason: 'timeout', message: `No data within ${timeoutMs}ms` };
      }

      const { done, value } = next;
      if (value?.length) buffered.push(value);
      const verdict = done ? inspector.end() : inspector.feed(value);

      if (verdict.kind === 'error') {
        release(reader);
        const { failure } = verdict;
        const message = String(failure.body.error.message);
        return { ok: false, reason: 'provider_error', message, failure };
      }
      if (verdict.kind === 'started') return { ok: true, stream: replay(reader, buffered) };
      if (done || !value?.length) {
        reader.releaseLock();
        return { ok: false, reason: 'empty', message: 'Stream ended with no data' };
      }
    }
  } catch (err) {
    release(reader);
    if (signal?.aborted) throw err;
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: 'error', message };
  } finally {
    clearTimeout(timer);
  }
}

/** The error response that stands in for a streaming 200 that failed its warm-up. */
export function warmupFailureResponse(warmup: WarmupFailure): Response {
  const { status, body } = warmup.failure ?? {
    status: HttpStatus.BAD_GATEWAY,
    body: { error: { message: `Stream warmup failed: ${warmup.message}` } },
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
