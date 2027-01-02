import { Logger } from '@nestjs/common';
import { ProtocolError, ProtocolErrorCode, Server } from '@modelcontextprotocol/server';
import { MCP_GATEWAY_CLIENT_NAME } from 'manifest-shared';
import type { GatewayCaller, McpGatewayService } from './mcp-gateway.service';
import { McpCallCancelledError } from './upstream-error';

const logger = new Logger('McpGateway');

/**
 * Builds the MCP server of ONE request, like the management server does. It
 * uses the low-level `Server`: `McpServer.registerTool` wants schema objects it
 * can validate with, and here the upstream's JSON Schema passes through as is.
 */
export function buildGatewayServer(
  gateway: McpGatewayService,
  caller: GatewayCaller,
  signal: AbortSignal,
): Server {
  const server = new Server(
    { name: MCP_GATEWAY_CLIENT_NAME, title: 'Manifest tools', version: '1.0.0' },
    // No `listChanged`: a server that lives for one request cannot notify anyone.
    { capabilities: { tools: { listChanged: false } } },
  );
  server.setRequestHandler('tools/list', () =>
    hideInternalErrors(async () => ({ tools: await gateway.listTools(caller) })),
  );
  server.setRequestHandler('tools/call', ({ params }) =>
    hideInternalErrors(async () => {
      const call = await gateway.callTool(caller, params.name, params.arguments, signal);
      return server.projectCallToolResult(call.result, call.outputSchema);
    }),
  );
  return server;
}

/** The SDK sends the message of any error to the client, so a database error must not reach it. */
async function hideInternalErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    if (!(error instanceof McpCallCancelledError)) {
      logger.error(
        `MCP gateway request failed: ${error instanceof Error ? error.stack : String(error)}`,
      );
    }
    throw new ProtocolError(ProtocolErrorCode.InternalError, 'Internal error');
  }
}
