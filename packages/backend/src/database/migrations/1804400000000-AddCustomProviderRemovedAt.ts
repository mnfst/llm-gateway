import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A removed custom provider keeps its row, so the requests it served still
 * show its name. Its name and alias go back to the account: the unique
 * indexes skip removed rows.
 */
export class AddCustomProviderRemovedAt1804400000000 implements MigrationInterface {
  name = 'AddCustomProviderRemovedAt1804400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "custom_providers" ADD COLUMN "removed_at" timestamp`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_custom_providers_tenant_name"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_custom_providers_tenant_name" ON "custom_providers" ("tenant_id", LOWER("name")) WHERE "removed_at" IS NULL`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_custom_providers_tenant_alias"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_custom_providers_tenant_alias" ON "custom_providers" ("tenant_id", LOWER("alias")) WHERE "alias" IS NOT NULL AND "removed_at" IS NULL`,
    );
  }

  /** The version before this one cannot tell a removed row: it gets its id in its name and no alias. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "custom_providers" SET "name" = "name" || ' (' || "id" || ')', "alias" = NULL WHERE "removed_at" IS NOT NULL`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_custom_providers_tenant_alias"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_custom_providers_tenant_alias" ON "custom_providers" ("tenant_id", LOWER("alias")) WHERE "alias" IS NOT NULL`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_custom_providers_tenant_name"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_custom_providers_tenant_name" ON "custom_providers" ("tenant_id", LOWER("name"))`,
    );
    await queryRunner.query(`ALTER TABLE "custom_providers" DROP COLUMN "removed_at"`);
  }
}
