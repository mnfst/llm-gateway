import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lets an account choose the models it uses, limit the ones a key may use, and
 * remove a connection while keeping its history.
 *
 * Every new column is nullable and starts NULL, which means "as before": all
 * the models of a connection are active, no key is limited, and no connection
 * is removed. Adding them rewrites no table; lock_timeout makes the migration
 * fail fast rather than queue behind a long query.
 *
 * The unique index on a connection's name now skips removed connections, so a
 * new one can take the name.
 */
export class AddModelAccess1804200000000 implements MigrationInterface {
  name = 'AddModelAccess1804200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.withLockTimeout(queryRunner, async () => {
      await queryRunner.query(
        `ALTER TABLE "tenant_providers" ADD COLUMN "model_selection" jsonb, ADD COLUMN "removed_at" timestamp`,
      );
      await queryRunner.query(`ALTER TABLE "agents" ADD COLUMN "allowed_models" jsonb`);
      await queryRunner.query(`DROP INDEX "IDX_tenant_providers_tenant_provider_auth_label"`);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "IDX_tenant_providers_tenant_provider_auth_label"
         ON "tenant_providers" ("tenant_id", "provider", "auth_type", LOWER("label"))
         WHERE "removed_at" IS NULL`,
      );
      await queryRunner.query(`
        CREATE TABLE "model_redirects" (
          "id" character varying NOT NULL,
          "tenant_id" character varying NOT NULL,
          "agent_id" character varying NOT NULL,
          "from_provider" character varying NOT NULL,
          "from_model" character varying NOT NULL,
          "to_route" jsonb NOT NULL,
          "created_at" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "PK_model_redirects" PRIMARY KEY ("id"),
          CONSTRAINT "FK_model_redirects_agent" FOREIGN KEY ("agent_id")
            REFERENCES "agents"("id") ON DELETE CASCADE
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "IDX_model_redirects_agent_model"
         ON "model_redirects" ("agent_id", "from_provider", "from_model")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_model_redirects_tenant" ON "model_redirects" ("tenant_id")`,
      );
    });
  }

  /**
   * A removed connection has no credential left, so the version before this one
   * cannot use it. Its name gets its id appended, since another connection may
   * have taken the name and the old index would refuse both.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.withLockTimeout(queryRunner, async () => {
      await queryRunner.query(`DROP TABLE "model_redirects"`);
      await queryRunner.query(
        `UPDATE "tenant_providers" SET "label" = "label" || ' (' || "id" || ')'
         WHERE "removed_at" IS NOT NULL`,
      );
      await queryRunner.query(`DROP INDEX "IDX_tenant_providers_tenant_provider_auth_label"`);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "IDX_tenant_providers_tenant_provider_auth_label"
         ON "tenant_providers" ("tenant_id", "provider", "auth_type", LOWER("label"))`,
      );
      await queryRunner.query(`ALTER TABLE "agents" DROP COLUMN "allowed_models"`);
      await queryRunner.query(
        `ALTER TABLE "tenant_providers" DROP COLUMN "removed_at", DROP COLUMN "model_selection"`,
      );
    });
  }

  /** `migration:revert` runs outside a transaction, where SET LOCAL has no effect. */
  private async withLockTimeout(queryRunner: QueryRunner, run: () => Promise<void>): Promise<void> {
    const local = queryRunner.isTransactionActive;
    await queryRunner.query(`SET ${local ? 'LOCAL ' : ''}lock_timeout = '5s'`);
    try {
      await run();
    } finally {
      if (!local) await queryRunner.query('RESET lock_timeout');
    }
  }
}
