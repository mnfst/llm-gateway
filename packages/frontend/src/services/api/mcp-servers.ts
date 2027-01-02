import type {
  AgentMcpServer,
  McpServerAuthType,
  McpServerDetail,
  McpServerSummary,
  McpToolCallPage,
} from 'manifest-shared';
import { fetchJson, fetchMutate } from './core.js';

/** Nothing here is cached: what a key can reach must never look older than it is. */
const LIVE = { cache: false };

export interface McpServerBody {
  name?: string;
  slug?: string;
  url?: string;
  auth_type?: McpServerAuthType;
  token?: string;
  headers?: Record<string, string>;
}

export interface McpAccessBody {
  enabled?: boolean;
  allowed_tools?: string[] | null;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const serverPath = (id: string) => `/mcp-servers/${encodeURIComponent(id)}`;
const agentPath = (agentName: string) => `/agents/${encodeURIComponent(agentName)}/mcp-servers`;

export async function getMcpServers(): Promise<McpServerSummary[]> {
  const { servers } = await fetchJson<{ servers: McpServerSummary[] }>(
    '/mcp-servers',
    undefined,
    LIVE,
  );
  return servers;
}

export function getMcpServer(id: string): Promise<McpServerDetail> {
  return fetchJson<McpServerDetail>(serverPath(id), undefined, LIVE);
}

/** Silent: the form shows what went wrong next to the fields. */
export function createMcpServer(body: McpServerBody): Promise<McpServerDetail> {
  return fetchMutate<McpServerDetail>('/mcp-servers', json('POST', body), { silent: true });
}

export function updateMcpServer(id: string, body: McpServerBody): Promise<McpServerDetail> {
  return fetchMutate<McpServerDetail>(serverPath(id), json('PATCH', body), { silent: true });
}

export function deleteMcpServer(id: string): Promise<void> {
  return fetchMutate(serverPath(id), { method: 'DELETE' });
}

/** Reads the tools again. The answer's `last_error` says whether it worked. */
export function refreshMcpServer(id: string): Promise<McpServerDetail> {
  return fetchMutate<McpServerDetail>(`${serverPath(id)}/refresh-tools`, { method: 'POST' });
}

/** Every server, as this key sees it. */
export async function getAgentMcpServers(agentName: string): Promise<AgentMcpServer[]> {
  const { servers } = await fetchJson<{ servers: AgentMcpServer[] }>(
    agentPath(agentName),
    undefined,
    LIVE,
  );
  return servers;
}

export function setAgentMcpServer(
  agentName: string,
  serverId: string,
  body: McpAccessBody,
): Promise<AgentMcpServer> {
  return fetchMutate<AgentMcpServer>(
    `${agentPath(agentName)}/${encodeURIComponent(serverId)}`,
    json('PUT', body),
  );
}

export function getMcpToolCalls(filters: {
  agent_name?: string;
  limit?: number;
}): Promise<McpToolCallPage> {
  return fetchJson<McpToolCallPage>(
    '/mcp-tool-calls',
    { agent_name: filters.agent_name, limit: filters.limit?.toString() },
    LIVE,
  );
}
