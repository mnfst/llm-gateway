import { SeedPlaygroundAgents1791400000000 } from './1791400000000-SeedPlaygroundAgents';

describe('SeedPlaygroundAgents1791400000000', () => {
  const migration = new SeedPlaygroundAgents1791400000000();
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const queryRunner = {
    query: jest.fn(async (sql: string, params?: unknown[]) => queries.push({ sql, params })),
  } as never;

  beforeEach(() => {
    queries.length = 0;
    (queryRunner as { query: jest.Mock }).query.mockClear();
  });

  describe('up()', () => {
    it('only relabels non-system agents that are not soft-deleted', async () => {
      await migration.up(queryRunner);
      const relabel = queries.find(
        (q) => q.sql.includes('UPDATE') && q.sql.includes('"is_system"'),
      );
      expect(relabel).toBeDefined();
      expect(relabel!.sql).toContain('"is_system" = false');
      expect(relabel!.sql).toContain('"deleted_at" IS NULL');
    });
  });

  describe('down()', () => {
    it('removes system agents and drops the is_system column', async () => {
      await migration.down(queryRunner);
      const deleteAgents = queries.find(
        (q) => q.sql.includes('DELETE FROM "agents"') && q.sql.includes('"is_system"'),
      );
      expect(deleteAgents).toBeDefined();
      const dropCol = queries.find(
        (q) => q.sql.includes('DROP COLUMN IF EXISTS') && q.sql.includes('"is_system"'),
      );
      expect(dropCol).toBeDefined();
    });
  });
});
