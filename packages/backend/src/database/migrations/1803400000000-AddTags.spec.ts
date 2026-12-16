import { QueryRunner } from 'typeorm';
import { AddTags1803400000000 } from './1803400000000-AddTags';

function fakeRunner(isTransactionActive = false): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    isTransactionActive,
    query: async (sql: string) => {
      queries.push(sql);
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

const ADD_COLUMNS = [
  `ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE "requests" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '{}'::jsonb`,
];

describe('AddTags1803400000000', () => {
  it('up creates the tenant_tags table, then adds the three tags columns, under a lock timeout', async () => {
    const { runner, queries } = fakeRunner(true);
    await new AddTags1803400000000().up(runner);
    expect(queries[0]).toBe(`SET LOCAL lock_timeout = '5s'`);
    // The table (and its lock on tenants) comes before any hot-table lock.
    expect(queries.slice(2)).toEqual(ADD_COLUMNS);
    const table = queries[1]!;
    expect(table).toContain('CREATE TABLE IF NOT EXISTS "tenant_tags"');
    expect(table).toContain('"name" character varying(40) NOT NULL');
    expect(table).toContain('"value" character varying(100) NOT NULL');
    expect(table).toContain('"first_seen_at" TIMESTAMP NOT NULL DEFAULT now()');
    expect(table).toContain('"last_seen_at" TIMESTAMP NOT NULL DEFAULT now()');
    expect(table).toContain('PRIMARY KEY ("tenant_id", "name", "value")');
    expect(table).toContain('REFERENCES "tenants"("id") ON DELETE CASCADE');
    expect(table).not.toMatch(/WITH TIME ZONE/i);
    expect(queries.join('\n')).not.toContain('allowed_tags');
  });

  it('sets and resets the session lock timeout outside a transaction', async () => {
    const { runner, queries } = fakeRunner(false);
    await new AddTags1803400000000().up(runner);
    expect(queries[0]).toBe(`SET lock_timeout = '5s'`);
    expect(queries[1]).toContain('CREATE TABLE IF NOT EXISTS "tenant_tags"');
    expect(queries.slice(2)).toEqual([...ADD_COLUMNS, 'RESET lock_timeout']);
  });

  it('resets the lock timeout even when a change fails', async () => {
    const queries: string[] = [];
    const runner = {
      isTransactionActive: false,
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.startsWith('ALTER TABLE "requests"')) throw new Error('lock timeout');
      },
    } as unknown as QueryRunner;
    await expect(new AddTags1803400000000().up(runner)).rejects.toThrow('lock timeout');
    expect(queries.at(-1)).toBe('RESET lock_timeout');
  });

  it('down drops the table, then the three columns', async () => {
    const { runner, queries } = fakeRunner(true);
    await new AddTags1803400000000().down(runner);
    expect(queries).toEqual([
      `DROP TABLE IF EXISTS "tenant_tags"`,
      `SET LOCAL lock_timeout = '5s'`,
      `ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "tags"`,
      `ALTER TABLE "requests" DROP COLUMN IF EXISTS "tags"`,
      `ALTER TABLE "agents" DROP COLUMN IF EXISTS "tags"`,
    ]);
  });
});
