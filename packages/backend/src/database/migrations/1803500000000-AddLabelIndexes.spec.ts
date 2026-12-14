import { QueryRunner } from 'typeorm';
import { AddLabelIndexes1803500000000 } from './1803500000000-AddLabelIndexes';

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

describe('AddLabelIndexes1803500000000', () => {
  it('runs outside a transaction so the indexes can build concurrently', () => {
    expect(new AddLabelIndexes1803500000000().transaction).toBe(false);
  });

  it('up builds both partial GIN indexes concurrently', async () => {
    const { runner, queries } = fakeRunner();
    await new AddLabelIndexes1803500000000().up(runner);
    expect(queries).toEqual([
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_agent_messages_labels" ON "agent_messages" USING gin ("labels" jsonb_path_ops) WHERE "labels" <> '{}'::jsonb`,
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_requests_labels" ON "requests" USING gin ("labels" jsonb_path_ops) WHERE "labels" <> '{}'::jsonb`,
    ]);
  });

  it('up drops an invalid leftover of a failed concurrent build first', async () => {
    const { runner, queries } = fakeRunner(['IDX_requests_labels']);
    await new AddLabelIndexes1803500000000().up(runner);
    expect(queries[1]).toBe('DROP INDEX CONCURRENTLY IF EXISTS "IDX_requests_labels"');
    expect(queries[2]).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS "IDX_requests_labels"');
  });

  it('down drops both indexes concurrently', async () => {
    const { runner, queries } = fakeRunner();
    await new AddLabelIndexes1803500000000().down(runner);
    expect(queries).toEqual([
      'DROP INDEX CONCURRENTLY IF EXISTS "IDX_agent_messages_labels"',
      'DROP INDEX CONCURRENTLY IF EXISTS "IDX_requests_labels"',
    ]);
  });
});
