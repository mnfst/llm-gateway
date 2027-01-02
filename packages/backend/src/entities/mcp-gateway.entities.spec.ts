import { getMetadataArgsStorage } from 'typeorm';
import { Agent } from './agent.entity';
import { AgentMcpServerAccess } from './agent-mcp-server.entity';
import { McpServerConnection } from './mcp-server.entity';
import { McpToolCall } from './mcp-tool-call.entity';

describe('MCP gateway entities', () => {
  const storage = getMetadataArgsStorage();

  it('drops the access of a key with the key, and with the server', () => {
    const relations = storage.relations.filter((r) => r.target === AgentMcpServerAccess);
    expect(
      relations.map((r) => [r.propertyName, (r.type as () => unknown)(), r.options.onDelete]),
    ).toEqual([
      ['agent', Agent, 'CASCADE'],
      ['server', McpServerConnection, 'CASCADE'],
    ]);
  });

  it('dates rows in the database', () => {
    const defaultOf = (target: unknown, name: string) =>
      (
        storage.columns.find((c) => c.target === target && c.propertyName === name)?.options
          .default as () => string
      )();
    expect(defaultOf(McpServerConnection, 'created_at')).toBe('NOW()');
    expect(defaultOf(McpToolCall, 'timestamp')).toBe('NOW()');
  });
});
