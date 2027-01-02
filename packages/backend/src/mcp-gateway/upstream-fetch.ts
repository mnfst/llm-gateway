import type { FetchLike } from '@modelcontextprotocol/client';

const END_SESSION_TIMEOUT_MS = 3000;

export interface UpstreamFetchOptions {
  url: URL;
  /** Ends every request of the exchange: deadline, caller gone, answer too large. */
  signal: AbortSignal;
  /** Bytes the whole exchange may read. */
  maxBytes: number;
  onTooLarge: () => void;
}

/**
 * The only way out to an upstream MCP server. On top of `fetch` it:
 * - keeps to the host the user typed, whatever asks for another one. The SDK
 *   follows a redirect only within the origin; this also covers the rest;
 * - counts the bytes of every answer, after decompression, and cuts the
 *   exchange when they pass the cap;
 * - skips the standalone GET stream. It only carries server notifications,
 *   which a connection closed after one call never uses.
 */
export function createUpstreamFetch(options: UpstreamFetchOptions): FetchLike {
  const { url, signal, maxBytes, onTooLarge } = options;
  let received = 0;

  return async (input, init) => {
    const target = new URL(input);
    if (target.hostname !== url.hostname) {
      throw new Error(`Manifest does not follow this server to another host.`);
    }
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    if (method === 'GET' && !headers.has('last-event-id')) {
      return new Response(null, { status: 405 });
    }
    // Ending the session happens after the answer, when `signal` may be spent.
    const limit = method === 'DELETE' ? AbortSignal.timeout(END_SESSION_TIMEOUT_MS) : signal;
    const response = await fetch(target, {
      ...init,
      // The SDK asks for `manual` and decides itself. Anything else must not follow.
      redirect: init?.redirect === 'manual' ? 'manual' : 'error',
      signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit,
    });
    if (!response.body) return response;
    const counted = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received <= maxBytes) return controller.enqueue(chunk);
          onTooLarge();
          controller.error(new Error('The answer is too large.'));
        },
      }),
    );
    return new Response(counted, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}
