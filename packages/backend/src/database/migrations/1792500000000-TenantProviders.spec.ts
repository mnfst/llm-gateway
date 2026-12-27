import { QueryRunner } from 'typeorm';
import { TenantProviders1792500000000 } from './1792500000000-TenantProviders';

/**
 * Drives the migration against a mocked queryRunner. The orphan-count probe
 * (`SELECT COUNT(*) ... WHERE "tenant_id" IS NULL`) is the only query whose
 * return value steers control flow, so the mock returns `orphanCount` for it
 * and records every SQL string for assertion.
 */
function makeRunner(orphanCount: number): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: jest.fn(async (sql: string) => {
      queries.push(sql);
      if (sql.includes('SELECT COUNT(*)') && sql.includes('"tenant_id" IS NULL')) {
        return [{ count: String(orphanCount) }];
      }
      return undefined;
    }),
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('TenantProviders1792500000000', () => {
  let migration: TenantProviders1792500000000;
  const originalForce = process.env.MANIFEST_MIGRATION_FORCE;

  beforeEach(() => {
    migration = new TenantProviders1792500000000();
    delete process.env.MANIFEST_MIGRATION_FORCE;
  });

  afterEach(() => {
    if (originalForce === undefined) delete process.env.MANIFEST_MIGRATION_FORCE;
    else process.env.MANIFEST_MIGRATION_FORCE = originalForce;
  });

  describe('up — orphan rows', () => {
    it('throws (without force) so the operator can inspect the orphans', async () => {
      const { runner, queries } = makeRunner(3);
      await expect(migration.up(runner)).rejects.toThrow(/3 user_providers row\(s\)/);
      // It aborts before the NOT NULL / rename steps.
      expect(queries.some((q) => q.includes('ALTER COLUMN "tenant_id" SET NOT NULL'))).toBe(false);
      expect(queries.some((q) => /DELETE\s+FROM\s+"user_providers"/i.test(q))).toBe(false);
    });

    it('deletes the orphans and continues when MANIFEST_MIGRATION_FORCE=1', async () => {
      process.env.MANIFEST_MIGRATION_FORCE = '1';
      const { runner, queries } = makeRunner(2);
      await migration.up(runner);

      expect(
        queries.some((q) =>
          /DELETE\s+FROM\s+"user_providers"\s+WHERE\s+"tenant_id"\s+IS\s+NULL/i.test(q),
        ),
      ).toBe(true);
      // Having cleared the orphans it proceeds to lock in the NOT NULL constraint.
      expect(queries.some((q) => q.includes('ALTER COLUMN "tenant_id" SET NOT NULL'))).toBe(true);
    });
  });
});
