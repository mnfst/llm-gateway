import { Injectable } from '@nestjs/common';
import {
  Client,
  StreamableHTTPClientTransport,
  isSpecType,
  type CallToolResult,
  type RequestOptions,
  type Tool,
} from '@modelcontextprotocol/client';
import type { McpSkippedTool } from 'manifest-shared';
import { z } from 'zod';
import { isSelfHosted } from '../common/utils/detect-self-hosted';
import { trackPendingWork } from '../common/utils/pending-work';
import { validatePublicUrl } from '../common/utils/url-validation';
import type { McpServerConnection, StoredMcpTool } from '../entities/mcp-server.entity';
import {
  MAX_CALL_RESPONSE_BYTES,
  MAX_LIST_RESPONSE_BYTES,
  MAX_TOOLS_PER_SERVER,
  listTimeoutMs,
  toolTimeoutMs,
} from './mcp-gateway.config';
import { decryptHeaders, type UpstreamHeaders } from './mcp-credentials';
import {
  McpCallCancelledError,
  McpUpstreamError,
  describeUpstreamFailure,
  isServerHttpError,
  timeoutError,
  tooLargeError,
  type FailureContext,
} from './upstream-error';
import { createUpstreamFetch } from './upstream-fetch';

export type UpstreamServer = Pick<
  McpServerConnection,
  'name' | 'url' | 'credentials_encrypted' | 'protocol_era'
>;

export interface UpstreamToolList {
  tools: StoredMcpTool[];
  invalid: McpSkippedTool[];
  era: 'legacy' | 'modern';
}

interface Exchange<T> {
  timeoutMs: number;
  maxBytes: number;
  /** The caller's own signal, when one waits for the answer. */
  signal?: AbortSignal;
  run: (client: Client, options: RequestOptions) => Promise<T>;
}

// Entries stay unchecked here: one malformed tool must not lose the others.
const ToolPage = z.looseObject({
  tools: z.array(z.unknown()),
  nextCursor: z.string().optional(),
});

/**
 * Talks to the MCP servers tenants connected. Every exchange opens its own
 * connection and closes it: nothing is kept between calls, so any replica can
 * serve any call.
 */
@Injectable()
export class McpUpstreamService {
  /** Reads the whole tool list. Throws a {@link McpUpstreamError} when it cannot. */
  async listTools(server: UpstreamServer): Promise<UpstreamToolList> {
    const read: Exchange<UpstreamToolList> = {
      timeoutMs: listTimeoutMs(),
      maxBytes: MAX_LIST_RESPONSE_BYTES,
      run: async (client, options) => ({
        ...sortTools(await this.readPages(client, options)),
        era: client.getProtocolEra() === 'modern' ? 'modern' : 'legacy',
      }),
    };
    // The stored generation is ignored on purpose: this read is what updates it.
    return this.exchange({ ...server, protocol_era: null }, read);
  }

  /** Calls one tool and returns its result as the server sent it. */
  callTool(
    server: UpstreamServer,
    tool: StoredMcpTool,
    args: Record<string, unknown> | undefined,
    signal: AbortSignal,
  ): Promise<CallToolResult> {
    // Without the output schema the client does not validate the result.
    const toolDefinition = { ...tool, outputSchema: undefined } as unknown as Tool;
    return this.exchange(server, {
      timeoutMs: toolTimeoutMs(),
      maxBytes: MAX_CALL_RESPONSE_BYTES,
      signal,
      run: (client, options) =>
        client.callTool({ name: tool.name, arguments: args }, { ...options, toolDefinition }),
    });
  }

  private async readPages(client: Client, options: RequestOptions): Promise<unknown[]> {
    if (!client.getServerCapabilities()?.tools) return [];
    const tools: unknown[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.request(
        { method: 'tools/list', params: cursor ? { cursor } : {} },
        ToolPage,
        options,
      );
      tools.push(...page.tools);
      cursor = page.nextCursor || undefined;
      // An empty page with a cursor could go on for ever.
      if (page.tools.length === 0) cursor = undefined;
    } while (cursor && tools.length <= MAX_TOOLS_PER_SERVER);
    return tools;
  }

  private async exchange<T>(server: UpstreamServer, exchange: Exchange<T>): Promise<T> {
    const headers = readHeaders(server);
    const context: FailureContext = {
      serverName: server.name,
      headers,
      timeoutMs: exchange.timeoutMs,
    };
    const deadline = AbortSignal.timeout(exchange.timeoutMs);
    const tooLarge = new AbortController();
    const signals = [deadline, tooLarge.signal, ...(exchange.signal ? [exchange.signal] : [])];
    const signal = AbortSignal.any(signals);
    try {
      return await untilAborted(signal, () =>
        this.connectAndRun(server, headers, exchange, signal, () => tooLarge.abort()),
      );
    } catch (error) {
      if (tooLarge.signal.aborted) throw tooLargeError(context, exchange.maxBytes);
      if (exchange.signal?.aborted) throw new McpCallCancelledError();
      if (deadline.aborted) throw timeoutError(context);
      throw describeUpstreamFailure(error, context);
    }
  }

  private async connectAndRun<T>(
    server: UpstreamServer,
    headers: UpstreamHeaders,
    exchange: Exchange<T>,
    signal: AbortSignal,
    onTooLarge: () => void,
  ): Promise<T> {
    // Checked when the server was saved too, but a name can point elsewhere since.
    await assertAllowedUrl(server.url);
    const url = new URL(server.url);
    const options: RequestOptions = { signal, timeout: exchange.timeoutMs };
    const fetchUpstream = createUpstreamFetch({
      url,
      signal,
      maxBytes: exchange.maxBytes,
      onTooLarge,
    });

    const attempt = async (era: UpstreamServer['protocol_era']): Promise<T> => {
      const transport = new StreamableHTTPClientTransport(url, {
        fetch: fetchUpstream,
        requestInit: { headers },
      });
      const client = new Client(
        { name: 'manifest', version: '1.0.0' },
        {
          versionNegotiation: { mode: 'auto' },
          // Manifest relays no prompt for user input, so a server that asks for one fails.
          inputRequired: { autoFulfill: false },
          logger: {},
        },
      );
      try {
        await client.connect(transport, {
          ...options,
          ...(era === 'legacy' ? { prior: { kind: 'legacy' as const } } : {}),
        });
        return await exchange.run(client, options);
      } finally {
        void trackPendingWork(closeConnection(client, transport));
      }
    };

    try {
      return await attempt(server.protocol_era);
    } catch (error) {
      // Some older servers answer 500 to the first question of the newer protocol.
      if (server.protocol_era !== null || !isServerHttpError(error) || signal.aborted) throw error;
      return attempt('legacy');
    }
  }
}

/** The rules custom providers follow: public HTTPS on Cloud, private hosts when self-hosted. */
export async function assertAllowedUrl(url: string): Promise<void> {
  try {
    await validatePublicUrl(url, { allowPrivate: isSelfHosted() });
  } catch (error) {
    throw new McpUpstreamError(
      `This MCP server URL is not allowed: ${error instanceof Error ? error.message : error}`,
    );
  }
}

function readHeaders(server: UpstreamServer): UpstreamHeaders {
  try {
    return decryptHeaders(server.credentials_encrypted);
  } catch {
    throw new McpUpstreamError(
      `Manifest can no longer read the credentials of the MCP server "${server.name}". Its owner can enter them again in Manifest.`,
    );
  }
}

function sortTools(entries: unknown[]): Pick<UpstreamToolList, 'tools' | 'invalid'> {
  const tools: StoredMcpTool[] = [];
  const invalid: McpSkippedTool[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const rawName = (entry as { name?: unknown } | null)?.name;
    const name = typeof rawName === 'string' && rawName ? rawName.slice(0, 200) : '(no name)';
    if (!isSpecType.Tool(entry)) {
      invalid.push({ name, reason: 'The server describes it in a way MCP does not allow.' });
    } else if (seen.has(entry.name)) {
      invalid.push({ name, reason: 'The server lists another tool with this name.' });
    } else if (tools.length >= MAX_TOOLS_PER_SERVER) {
      invalid.push({ name, reason: `Manifest takes ${MAX_TOOLS_PER_SERVER} tools per server.` });
      break;
    } else {
      seen.add(entry.name);
      tools.push(entry as StoredMcpTool);
    }
  }
  return { tools, invalid };
}

/** Runs `work`, but stops waiting for it as soon as the signal fires. */
function untilAborted<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    work()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

async function closeConnection(
  client: Client,
  transport: StreamableHTTPClientTransport,
): Promise<void> {
  // A server with sessions frees this one now instead of waiting for it to expire.
  await transport.terminateSession().catch(() => undefined);
  await client.close().catch(() => undefined);
}
