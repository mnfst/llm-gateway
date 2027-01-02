import { Injectable } from '@nestjs/common';
import { ProtocolError, ProtocolErrorCode, type Tool } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { mcpExposedToolName, splitMcpToolName } from 'manifest-shared';
import type { IngestionContext } from '../otlp/interfaces/ingestion-context.interface';
import { McpAccessService } from './mcp-access.service';
import { McpServersService } from './mcp-servers.service';
import { McpToolCallsService } from './mcp-tool-calls.service';
import { McpUpstreamService } from './mcp-upstream.service';
import { McpCallCancelledError, McpUpstreamError } from './upstream-error';

export type GatewayCaller = Pick<IngestionContext, 'tenantId' | 'agentId'>;

export interface GatewayToolResult {
  result: CallToolResult;
  /** What the tool declares it returns, for the protocol layer. */
  outputSchema?: Record<string, unknown>;
}

/** Serves the tools of the MCP servers that are on for a key. */
@Injectable()
export class McpGatewayService {
  constructor(
    private readonly access: McpAccessService,
    private readonly servers: McpServersService,
    private readonly upstream: McpUpstreamService,
    private readonly calls: McpToolCallsService,
  ) {}

  /** Answers from the stored lists: no upstream server can slow this down or break it. */
  async listTools({ tenantId, agentId }: GatewayCaller): Promise<Tool[]> {
    const granted = await this.access.granted(tenantId, agentId);
    this.servers.refreshStale(granted.map(({ server }) => server));
    return granted.flatMap(({ server, tools }) =>
      tools.map(
        (tool) =>
          ({ ...tool, name: mcpExposedToolName(server.slug, tool.name) }) as unknown as Tool,
      ),
    );
  }

  /**
   * Forwards one call and logs it. Throws for a tool the key cannot use, which
   * is a protocol error; anything that goes wrong upstream is a tool result the
   * calling model can read.
   */
  async callTool(
    caller: GatewayCaller,
    exposedName: string,
    args: Record<string, unknown> | undefined,
    signal: AbortSignal,
  ): Promise<GatewayToolResult> {
    const startedAt = Date.now();
    const { slug, tool: toolName } = nameParts(exposedName);
    const found = await this.access.lookup(caller.tenantId, caller.agentId, slug, toolName);
    const call = { ...caller, serverId: found.server?.id ?? null, serverSlug: slug };
    const record = (
      status: Parameters<McpToolCallsService['record']>[0]['status'],
      error?: string,
    ) => this.calls.record({ ...call, tool: toolName, status, error, startedAt });

    if ('refusal' in found) {
      record('refused', found.refusal);
      // The same sentence whatever the reason: a key learns nothing about tools it cannot use.
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        `Unknown tool: ${exposedName.slice(0, 200)}`,
      );
    }

    const { server, tool } = found;
    try {
      const result = await this.upstream.callTool(server, tool, args, signal);
      record(result.isError ? 'tool_error' : 'success');
      return { result, outputSchema: tool.outputSchema as Record<string, unknown> | undefined };
    } catch (error) {
      if (error instanceof McpCallCancelledError) {
        record('cancelled');
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      record('failed', message);
      if (!(error instanceof McpUpstreamError)) throw error;
      return { result: { content: [{ type: 'text', text: message }], isError: true } };
    }
  }

  /** Logs a call Manifest refused before looking at the tool: a rate or plan limit. */
  recordRefusal(
    caller: GatewayCaller,
    exposedName: string,
    error: string,
    startedAt: number,
  ): void {
    const { slug, tool } = nameParts(exposedName);
    this.calls.record({
      ...caller,
      serverId: null,
      serverSlug: slug,
      tool,
      status: 'refused',
      error,
      startedAt,
    });
  }
}

function nameParts(exposedName: string): { slug: string; tool: string } {
  return splitMcpToolName(exposedName) ?? { slug: '', tool: exposedName };
}
