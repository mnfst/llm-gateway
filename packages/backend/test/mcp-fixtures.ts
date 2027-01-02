import type { McpServerConnection } from '../src/entities/mcp-server.entity';

/** A stored MCP server with a tool of every kind. */
export const serverRow = (over: Partial<McpServerConnection> = {}): McpServerConnection => ({
  id: 's1',
  tenant_id: 't1',
  slug: 'demo',
  name: 'Demo',
  url: 'https://mcp.example.com/mcp',
  auth_type: 'bearer',
  credentials_encrypted: 'cipher',
  header_names: ['Authorization'],
  tools: [
    { name: 'plain', description: 7 },
    { name: 'titled', title: 'Titled', description: 'What it does' },
    { name: 'annotated', annotations: { title: 'Annotated' } },
    { name: 'bad name' },
  ],
  invalid_tools: [{ name: 'odd', reason: 'Not a tool.' }],
  protocol_era: 'modern',
  tools_read_at: new Date('2027-01-02T10:00:00Z'),
  refresh_attempted_at: null,
  last_error: null,
  created_at: new Date('2027-01-01T10:00:00Z'),
  ...over,
});
