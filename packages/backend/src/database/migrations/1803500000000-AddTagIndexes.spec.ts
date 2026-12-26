import { QueryRunner } from 'typeorm';
import { AddTagIndexes1803500000000 } from './1803500000000-AddTagIndexes';

function fakeRunner(invalid: string[] = []): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.startsWith('SELECT 1 FROM pg_index')) {
        return invalid.includes(String(params?.[0])) ? [{ '?column?': 1 }] : [];
      }
      queries.push(sql);
      return [];
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('AddTagIndexes1803500000000', () => {
  it('runs outside a transaction so the indexes can build concurrently', () => {
    expect(new AddTagIndexes1803500000000().transaction).toBe(false);
  });

  it('up builds both partial GIN indexes concurrently', async () => {
    const { runner, queries } = fakeRunner();
    await new AddTagIndexes1803500000000().up(runner);
    expect(queries).toEqual([
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_agent_messages_tags" ON "agent_messages" USING gin ("tags" jsonb_path_ops) WHERE "tags" <> '{}'::jsonb`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_requests_tags" ON "requests" USING gin ("tags" jsonb_path_ops) WHERE "tags" <> '{}'::jsonb`,
    ]);
  });

  it('up drops an invalid leftover of a failed concurrent build first', async () => {
    const { runner, queries } = fakeRunner(['IDX_requests_tags']);
    await new AddTagIndexes1803500000000().up(runner);
    expect(queries[1]).toBe('DROP INDEX CONCURRENTLY IF EXISTS "IDX_requests_tags"');
    expect(queries[2]).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_requests_tags"');
  });

  it('down drops both indexes concurrently', async () => {
    const { runner, queries } = fakeRunner();
    await new AddTagIndexes1803500000000().down(runner);
    expect(queries).toEqual([
      'DROP INDEX CONCURRENTLY IF EXISTS "IDX_agent_messages_tags"',
      'DROP INDEX CONCURRENTLY IF EXISTS "IDX_requests_tags"',
    ]);
  });
});
