import type { AgentMcpServer } from 'manifest-shared';

/** A connected server with two tools, as a key sees it. */
export function mcpServer(over: Partial<AgentMcpServer> = {}): AgentMcpServer {
  return {
    id: 's1',
    slug: 'demo',
    name: 'Demo',
    url: 'https://mcp.example.com/mcp',
    auth_type: 'bearer',
    has_credentials: true,
    header_names: ['Authorization'],
    tool_count: 2,
    skipped_tool_count: 0,
    tools_read_at: new Date().toISOString(),
    last_error: null,
    created_at: '2027-01-01T00:00:00.000Z',
    tools: [
      { name: 'add', exposed_name: 'demo_add', title: null, description: '<b>Adds</b>' },
      { name: 'sub', exposed_name: 'demo_sub', title: null, description: null },
    ],
    skipped_tools: [],
    enabled: false,
    allowed_tools: null,
    ...over,
  };
}
