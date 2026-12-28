import { QueryRunner } from 'typeorm';
import { TenantOwnerColumn1792400000000 } from './1792400000000-TenantOwnerColumn';

describe('TenantOwnerColumn1792400000000', () => {
  let migration: TenantOwnerColumn1792400000000;
  const queries: string[] = [];
  let queryRunner: QueryRunner;

  beforeEach(() => {
    migration = new TenantOwnerColumn1792400000000();
    queries.length = 0;
    queryRunner = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
      }),
    } as unknown as QueryRunner;
  });

  describe('up', () => {
    it('backfills owner_user_id by copying name where it is still null', async () => {
      await migration.up(queryRunner);
      const backfill = queries.find((q) => q.includes('UPDATE "tenants"'));
      expect(backfill).toBeDefined();
      expect(backfill).toContain('SET "owner_user_id" = "name"');
      expect(backfill).toContain('WHERE "owner_user_id" IS NULL');
    });

    it('creates a partial unique index only where owner_user_id is set', async () => {
      await migration.up(queryRunner);
      const index = queries.find((q) => q.includes('"uq_tenants_owner_user"'));
      expect(index).toBeDefined();
      expect(index).toContain('CREATE UNIQUE INDEX IF NOT EXISTS');
      expect(index).toContain('ON "tenants" ("owner_user_id")');
      expect(index).toContain('WHERE "owner_user_id" IS NOT NULL');
    });
  });

  describe('down', () => {
    it('drops the index and the owner_user_id column', async () => {
      await migration.down(queryRunner);
      expect(queries.some((q) => q.includes('DROP INDEX IF EXISTS "uq_tenants_owner_user"'))).toBe(
        true,
      );
      expect(
        queries.some(
          (q) =>
            q.includes('ALTER TABLE "tenants"') &&
            q.includes('DROP COLUMN IF EXISTS "owner_user_id"'),
        ),
      ).toBe(true);
    });
  });
});
