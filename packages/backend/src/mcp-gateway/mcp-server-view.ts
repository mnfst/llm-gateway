import {
  isMcpToolName,
  mcpExposedToolName,
  type McpServerDetail,
  type McpServerSummary,
  type McpServerTool,
  type McpSkippedTool,
} from 'manifest-shared';
import type { McpServerConnection, StoredMcpTool } from '../entities/mcp-server.entity';

type NamedTools = Pick<McpServerConnection, 'slug' | 'tools' | 'invalid_tools'>;

function isOffered(slug: string, tool: StoredMcpTool): boolean {
  return tool.name !== '' && isMcpToolName(mcpExposedToolName(slug, tool.name));
}

/** The stored tools agents can be offered: those whose name with the slug is a valid tool name. */
export function offeredTools(server: NamedTools): StoredMcpTool[] {
  return (server.tools ?? []).filter((tool) => isOffered(server.slug, tool));
}

function skippedTools(server: NamedTools): McpSkippedTool[] {
  const badNames = (server.tools ?? [])
    .filter((tool) => !isOffered(server.slug, tool))
    .map(({ name }) => ({
      name,
      reason:
        'Its name is empty or, with the server prefix, longer than 128 characters or has a character other than letters, digits, "_", "-" and ".".',
    }));
  return [...badNames, ...server.invalid_tools];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** What the management surfaces may see of a server. Never its credentials. */
export function toServerDetail(server: McpServerConnection): McpServerDetail {
  const tools: McpServerTool[] = offeredTools(server).map((tool) => ({
    name: tool.name,
    exposed_name: mcpExposedToolName(server.slug, tool.name),
    title: text(tool.title) ?? text((tool.annotations as { title?: unknown } | undefined)?.title),
    description: text(tool.description),
  }));
  const skipped = skippedTools(server);
  return {
    id: server.id,
    slug: server.slug,
    name: server.name,
    url: server.url,
    auth_type: server.auth_type,
    has_credentials: server.credentials_encrypted !== null,
    header_names: server.header_names,
    tool_count: tools.length,
    skipped_tool_count: skipped.length,
    tools_read_at: server.tools_read_at?.toISOString() ?? null,
    last_error: server.last_error,
    created_at: server.created_at.toISOString(),
    tools,
    skipped_tools: skipped,
  };
}

export function toServerSummary(server: McpServerConnection): McpServerSummary {
  const { tools: _tools, skipped_tools: _skipped, ...summary } = toServerDetail(server);
  return summary;
}
