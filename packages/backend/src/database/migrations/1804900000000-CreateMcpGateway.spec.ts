import type { QueryRunner } from 'typeorm';
import { CreateMcpGateway1804900000000 } from './1804900000000-CreateMcpGateway';

describe('CreateMcpGateway1804900000000', () => {
  const TABLES = ['mcp_servers', 'agent_mcp_servers', 'mcp_tool_calls'];

  it('creates the three tables, and drops them in reverse order', async () => {
    const query = jest.fn().mockResolvedValue(undefined);
    const runner = { query } as unknown as QueryRunner;
    const migration = new CreateMcpGateway1804900000000();

    await migration.up(runner);
    const created = query.mock.calls
      .map(([sql]) => /CREATE TABLE IF NOT EXISTS "(\w+)"/.exec(sql)?.[1])
      .filter(Boolean);
    expect(created).toEqual(TABLES);
    const schema = query.mock.calls.map(([sql]) => sql).join('\n');
    for (const rule of [
      'UNIQUE ("tenant_id", "slug")',
      'PRIMARY KEY ("agent_id", "mcp_server_id")',
      // A row on its own gives nothing.
      '"enabled" boolean NOT NULL DEFAULT false',
      'FOREIGN KEY ("mcp_server_id") REFERENCES "mcp_servers"("id") ON DELETE CASCADE',
      '("tenant_id", "timestamp", "id")',
      '("agent_id", "timestamp", "id")',
      '("tenant_id", "mcp_server_id", "timestamp", "id")',
    ]) {
      expect(schema).toContain(rule);
    }

    query.mockClear();
    await migration.down(runner);
    const dropped = query.mock.calls.map(([sql]) => /DROP TABLE IF EXISTS "(\w+)"/.exec(sql)?.[1]);
    expect(dropped).toEqual([...TABLES].reverse());
  });
});
