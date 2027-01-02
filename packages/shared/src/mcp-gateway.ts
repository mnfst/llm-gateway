/**
 * The MCP gateway: MCP servers a tenant connected, which keys may use them, and
 * the log of tool calls. Shared by the backend, the dashboard and the CLI.
 */

/** How Manifest signs in to an MCP server. OAuth can join this list later. */
export const MCP_SERVER_AUTH_TYPES = ['none', 'bearer', 'headers'] as const;
export type McpServerAuthType = (typeof MCP_SERVER_AUTH_TYPES)[number];

/**
 * - `success`: the tool answered.
 * - `tool_error`: the tool ran and answered with an error of its own.
 * - `failed`: Manifest could not complete the call (unreachable, timeout, credentials).
 * - `refused`: Manifest did not forward the call (unknown tool, turned off, a limit).
 * - `cancelled`: the caller left before the answer.
 */
export const MCP_TOOL_CALL_STATUSES = [
  'success',
  'tool_error',
  'failed',
  'refused',
  'cancelled',
] as const;
export type McpToolCallStatus = (typeof MCP_TOOL_CALL_STATUSES)[number];

/** Where an agent's MCP client connects, under the Manifest origin. */
export const MCP_GATEWAY_PATH = '/v1/mcp';
/** Name of the client entry. `manifest` is the one of the management server. */
export const MCP_GATEWAY_CLIENT_NAME = 'manifest-tools';

export const MCP_SERVER_SLUG_MAX_LENGTH = 32;
export const MCP_SERVER_NAME_MAX_LENGTH = 100;
const SLUG_RE = /^[a-z0-9-]+$/;
/** The tool names the MCP specification allows. */
const TOOL_NAME_RE = /^[A-Za-z0-9._-]{1,128}$/;

export function isMcpServerSlug(value: string): boolean {
  return value.length <= MCP_SERVER_SLUG_MAX_LENGTH && SLUG_RE.test(value);
}

/** The slug a server gets from its name. Never empty. */
export function mcpServerSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MCP_SERVER_SLUG_MAX_LENGTH)
    .replace(/^-|-$/g, '');
  return slug || 'server';
}

/** The name an agent sees. A slug has no underscore, so the first one separates the two. */
export function mcpExposedToolName(slug: string, tool: string): string {
  return `${slug}_${tool}`;
}

export function isMcpToolName(name: string): boolean {
  return TOOL_NAME_RE.test(name);
}

export function splitMcpToolName(exposed: string): { slug: string; tool: string } | null {
  const separator = exposed.indexOf('_');
  if (separator < 1 || separator === exposed.length - 1) return null;
  return { slug: exposed.slice(0, separator), tool: exposed.slice(separator + 1) };
}

/** A tool of a connected server, as the management surfaces show it. */
export interface McpServerTool {
  name: string;
  exposed_name: string;
  title: string | null;
  description: string | null;
}

/** A tool agents cannot see, and why. */
export interface McpSkippedTool {
  name: string;
  reason: string;
}

/** A connected server. Credentials are write-only: only the header names come back. */
export interface McpServerSummary {
  id: string;
  slug: string;
  name: string;
  url: string;
  auth_type: McpServerAuthType;
  has_credentials: boolean;
  header_names: string[];
  tool_count: number;
  skipped_tool_count: number;
  /** When the tool list was last read, or null when it never was. */
  tools_read_at: string | null;
  /** Why the last read failed, or null when it worked. */
  last_error: string | null;
  created_at: string;
}

export interface McpServerDetail extends McpServerSummary {
  tools: McpServerTool[];
  skipped_tools: McpSkippedTool[];
}

/** One server as one key sees it. `allowed_tools: null` means every tool. */
export interface AgentMcpServer extends McpServerDetail {
  enabled: boolean;
  allowed_tools: string[] | null;
}

export interface McpToolCallRow {
  id: string;
  timestamp: string;
  agent_name: string;
  agent_display_name: string | null;
  mcp_server_id: string | null;
  /** Name of the server, or null when it was deleted or never existed. */
  server_name: string | null;
  server_slug: string;
  tool: string;
  status: McpToolCallStatus;
  error: string | null;
  duration_ms: number;
}

export interface McpToolCallPage {
  items: McpToolCallRow[];
  next_cursor: string | null;
}
