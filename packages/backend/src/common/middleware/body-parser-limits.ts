import * as express from 'express';
import type { Duplex } from 'stream';

export const API_BODY_LIMIT = '1mb';
export const PROXY_BODY_LIMIT = '512mb';
/** Arguments of an MCP tool call. The MCP SDK takes the same by default. */
export const MCP_GATEWAY_BODY_LIMIT = '4mb';
export const PROXY_BODY_LIMIT_BYTES = 512 * 1024 * 1024;
// A small compressed body can take a lot of memory once inflated, so compressed
// bodies share half of the budget and always leave the rest to the others.
export const PROXY_INFLATED_LIMIT_BYTES = PROXY_BODY_LIMIT_BYTES / 2;

interface BodyParserError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  if (!(err instanceof Error)) return false;
  const maybe = err as BodyParserError;
  return typeof maybe.type === 'string' || maybe.status === 413 || maybe.statusCode === 413;
}

function rejectOverBudget(res: express.Response): void {
  res.status(429).json({
    message: 'Too many large proxy requests in flight',
    error: 'Too Many Requests',
    statusCode: 429,
  });
}

function rejectTooLarge(res: express.Response): void {
  res.status(413).json({
    message: 'Request body is too large',
    error: 'Payload Too Large',
    statusCode: 413,
  });
}

interface ActiveBytes {
  bytes: number;
  inflatedBytes: number;
}

/**
 * Count what the body parser holds for this request, not the declared length,
 * until the response ends: the budget bounds the memory bodies really use.
 */
function trackBody(req: express.Request, res: express.Response, active: ActiveBytes): void {
  let heldBytes = 0;
  let inflater: Duplex | undefined;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    active.bytes -= heldBytes;
    if (inflater) active.inflatedBytes -= heldBytes;
  };

  // The body parser holds what it has read until its stream closes, so stop
  // reading and close it.
  const refuse = () => {
    req.pause();
    inflater?.destroy();
    if (res.headersSent) {
      req.destroy();
      return;
    }
    res.setHeader('Connection', 'close');
    if (inflater && heldBytes > PROXY_INFLATED_LIMIT_BYTES) rejectTooLarge(res);
    else rejectOverBudget(res);
  };

  const hold = (chunk: Buffer) => {
    if (released) return;
    heldBytes += chunk.length;
    active.bytes += chunk.length;
    if (inflater) active.inflatedBytes += chunk.length;
    const overBudget =
      active.bytes > PROXY_BODY_LIMIT_BYTES && (inflater !== undefined || !req.complete);
    const overInflated =
      inflater !== undefined && active.inflatedBytes > PROXY_INFLATED_LIMIT_BYTES;
    if (overBudget || overInflated) refuse();
  };
  req.on('data', hold);

  // The body parser pipes a compressed body into a decompressor and keeps only
  // the output, so count that instead of the bytes on the wire.
  const pipe = req.pipe;
  req.pipe = <T extends NodeJS.WritableStream>(destination: T, options?: { end?: boolean }): T => {
    req.off('data', hold);
    inflater = destination as unknown as Duplex;
    inflater.on('data', hold);
    return pipe.call(req, destination, options) as T;
  };
  res.once('finish', release);
  res.once('close', release);
}

export function createProxyBodyBudgetMiddleware(): express.RequestHandler {
  const active: ActiveBytes = { bytes: 0, inflatedBytes: 0 };

  return (req, res, next) => {
    const rawLength = req.headers['content-length'];
    const contentLength = Array.isArray(rawLength) ? rawLength[0] : rawLength;
    if (!contentLength) {
      const rawTransferEncoding = req.headers['transfer-encoding'];
      const transferEncoding = Array.isArray(rawTransferEncoding)
        ? rawTransferEncoding.join(',')
        : rawTransferEncoding;
      if (!transferEncoding?.toLowerCase().includes('chunked')) {
        next();
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        res.status(411).json({
          message: 'Content-Length is required for proxy request bodies',
          error: 'Length Required',
          statusCode: 411,
        });
        return;
      }
    }

    const bodyBytes = Number.parseInt(contentLength || '0', 10);
    if (!Number.isFinite(bodyBytes) || bodyBytes < 0) {
      res.status(400).json({
        message: 'Invalid Content-Length header',
        error: 'Bad Request',
        statusCode: 400,
      });
      return;
    }

    if (bodyBytes > PROXY_BODY_LIMIT_BYTES) {
      res.status(413).json({
        message: `Request body exceeds ${PROXY_BODY_LIMIT}`,
        error: 'Payload Too Large',
        statusCode: 413,
      });
      return;
    }

    if (active.bytes + bodyBytes > PROXY_BODY_LIMIT_BYTES) {
      rejectOverBudget(res);
      return;
    }

    trackBody(req, res, active);
    next();
  };
}

export function bodyParserErrorHandler(
  err: unknown,
  _req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  if (!isBodyParserError(err)) {
    next(err);
    return;
  }

  if (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413) {
    rejectTooLarge(res);
    return;
  }

  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    res.status(400).json({
      message: 'Invalid JSON request body',
      error: 'Bad Request',
      statusCode: 400,
    });
    return;
  }

  next(err);
}
