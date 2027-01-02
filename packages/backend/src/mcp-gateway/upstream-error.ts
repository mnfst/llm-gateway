import { ProtocolError, SdkError, SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client';
import { scrubUpstreamText, type UpstreamHeaders } from './mcp-credentials';

/**
 * Manifest could not get an answer from an upstream MCP server. The message is
 * a sentence that names the server: the calling model reads it, and so does the
 * owner in the dashboard. It never holds a credential.
 */
export class McpUpstreamError extends Error {}

/** The caller left, so nobody waits for the answer any more. */
export class McpCallCancelledError extends Error {}

export interface FailureContext {
  serverName: string;
  headers: UpstreamHeaders;
  timeoutMs: number;
}

export function timeoutError({ serverName, timeoutMs }: FailureContext): McpUpstreamError {
  const seconds = Math.round(timeoutMs / 100) / 10;
  const unit = seconds === 1 ? 'second' : 'seconds';
  return new McpUpstreamError(
    `The MCP server "${serverName}" did not answer within ${seconds} ${unit}.`,
  );
}

export function tooLargeError(ctx: FailureContext, maxBytes: number): McpUpstreamError {
  const megabytes = Math.round(maxBytes / (1024 * 1024));
  return new McpUpstreamError(
    `The MCP server "${ctx.serverName}" answered with more than ${megabytes} MB, the most Manifest relays.`,
  );
}

/** Whether the server answered with an HTTP error that is not about credentials. */
export function isServerHttpError(error: unknown): boolean {
  return error instanceof SdkHttpError && error.status >= 500;
}

/** Turns whatever the SDK threw into a sentence that names the server. */
export function describeUpstreamFailure(error: unknown, ctx: FailureContext): McpUpstreamError {
  if (error instanceof McpUpstreamError) return error;
  const server = `The MCP server "${ctx.serverName}"`;
  const detail = scrubUpstreamText(upstreamMessage(error), ctx.headers);
  const because = detail ? `: ${detail}` : '.';

  if (error instanceof SdkHttpError && error.status) {
    if (error.status === 401 || error.status === 403) return credentialsError(error.status, ctx);
    return new McpUpstreamError(`${server} answered with HTTP ${error.status}${because}`);
  }
  if (error instanceof ProtocolError) {
    return new McpUpstreamError(`${server} refused the request${because}`);
  }
  if (error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout) {
    return timeoutError(ctx);
  }
  const network = networkErrorCode(error);
  if (network) {
    return new McpUpstreamError(
      `Manifest could not reach the MCP server "${ctx.serverName}" (${network}).`,
    );
  }
  return new McpUpstreamError(`${server} did not answer as an MCP server should${because}`);
}

function credentialsError(status: number, ctx: FailureContext): McpUpstreamError {
  const sent = Object.keys(ctx.headers).length > 0;
  return new McpUpstreamError(
    sent
      ? `The MCP server "${ctx.serverName}" refused the credentials Manifest holds for it (HTTP ${status}). Its owner can update them in Manifest.`
      : `The MCP server "${ctx.serverName}" asks for credentials and Manifest holds none for it (HTTP ${status}). Its owner can add them in Manifest.`,
  );
}

function upstreamMessage(error: unknown): string {
  if (error instanceof SdkHttpError) {
    const isRedirect = error.status >= 300 && error.status < 400;
    const body = typeof error.data.text === 'string' ? error.data.text : '';
    const text = isRedirect ? error.message : body;
    // An HTML error page says nothing useful in one line.
    return /^\s*</.test(text) ? '' : text;
  }
  return error instanceof Error ? error.message : String(error);
}

/** The system error code (`ECONNREFUSED`, `ENOTFOUND`…) under the SDK's and fetch's wrappers. */
function networkErrorCode(error: unknown): string | null {
  let current = error as { code?: unknown; cause?: unknown; errors?: unknown[] } | undefined;
  for (let depth = 0; depth < 6 && current; depth++) {
    const { code } = current;
    if (typeof code === 'string' && /^(E[A-Z]{3,}|EAI_[A-Z]+|UND_ERR_\w+|\w*CERT\w*)$/.test(code))
      return code;
    current = (current.errors?.[0] ?? current.cause) as typeof current;
  }
  return null;
}
