import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Limits per tag (Spec 01, C6). A notification rule targets one key
 * (target_type 'agent', every rule written before this migration) or one tag
 * pair (target_type 'tag'). The CHECK keeps each rule on exactly one target.
 *
 * Every ADD COLUMN has a constant default or none, so Postgres rewrites no
 * table. Existing rules read target_type 'agent' and keep blocking as before.
 *
 * The ALTERs still take an ACCESS EXCLUSIVE lock on notification_rules, which
 * the proxy reads on every request (block rules). As in 1803400000000,
 * lock_timeout makes the migration fail fast rather than queue every proxy
 * request behind it when a long query already holds the table.
 */
export class AddTagLimitTargets1803600000000 implements MigrationInterface {
  name = 'AddTagLimitTargets1803600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.withBoundedLockWait(queryRunner, async () => {
      await queryRunner.query(
        `ALTER TABLE "notification_rules" ADD COLUMN "target_type" varchar(8) NOT NULL DEFAULT 'agent'`,
      );
      await queryRunner.query(`ALTER TABLE "notification_rules" ADD COLUMN "tag_name" varchar(40)`);
      await queryRunner.query(
        `ALTER TABLE "notification_rules" ADD COLUMN "tag_value" varchar(100)`,
      );
      await queryRunner.query(
        `ALTER TABLE "notification_rules" ALTER COLUMN "agent_id" DROP NOT NULL`,
      );
      await queryRunner.query(
        `ALTER TABLE "notification_rules" ALTER COLUMN "agent_name" DROP NOT NULL`,
      );
      await queryRunner.query(`
        ALTER TABLE "notification_rules" ADD CONSTRAINT "CHK_notification_rules_target" CHECK (
          ("target_type" = 'agent' AND "agent_id" IS NOT NULL AND "agent_name" IS NOT NULL
            AND "tag_name" IS NULL AND "tag_value" IS NULL)
          OR ("target_type" = 'tag' AND "agent_id" IS NULL AND "agent_name" IS NULL
            AND "tag_name" IS NOT NULL AND "tag_value" IS NOT NULL)
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_notification_rules_tag" ON "notification_rules" ("tenant_id", "tag_name", "tag_value") WHERE "target_type" = 'tag'`,
      );
      await queryRunner.query(
        `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" DROP NOT NULL`,
      );
      await queryRunner.query(
        `ALTER TABLE "notification_logs" ADD COLUMN "target_tag" varchar(150)`,
      );
    });
  }

  /**
   * All or nothing: `migration:revert` runs with `--transaction none`, and the
   * deletes below must not commit when a later statement fails (a lock
   * timeout), or the migration stays applied with its tag limits gone.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    const ownTransaction = !queryRunner.isTransactionActive;
    if (ownTransaction) await queryRunner.startTransaction();
    try {
      await this.revert(queryRunner);
      if (ownTransaction) await queryRunner.commitTransaction();
    } catch (error) {
      if (ownTransaction) await queryRunner.rollbackTransaction();
      throw error;
    }
  }

  private async revert(queryRunner: QueryRunner): Promise<void> {
    await this.withBoundedLockWait(queryRunner, async () => {
      await queryRunner.query(
        `DELETE FROM "notification_logs" WHERE "rule_id" IN (SELECT "id" FROM "notification_rules" WHERE "target_type" = 'tag')`,
      );
      await queryRunner.query(`DELETE FROM "notification_rules" WHERE "target_type" = 'tag'`);
      // A deleted rule leaves its logs behind (no foreign key), and a tag rule's
      // logs have no agent_name: drop them too, or SET NOT NULL below fails.
      await queryRunner.query(`DELETE FROM "notification_logs" WHERE "agent_name" IS NULL`);
      await queryRunner.query(`ALTER TABLE "notification_logs" DROP COLUMN "target_tag"`);
      await queryRunner.query(
        `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" SET NOT NULL`,
      );
      await queryRunner.query(`DROP INDEX "IDX_notification_rules_tag"`);
      await queryRunner.query(
        `ALTER TABLE "notification_rules" DROP CONSTRAINT "CHK_notification_rules_target"`,
      );
      await queryRunner.query(
        `ALTER TABLE "notification_rules" ALTER COLUMN "agent_name" SET NOT NULL`,
      );
      await queryRunner.query(
        `ALTER TABLE "notification_rules" ALTER COLUMN "agent_id" SET NOT NULL`,
      );
      await queryRunner.query(`ALTER TABLE "notification_rules" DROP COLUMN "tag_value"`);
      await queryRunner.query(`ALTER TABLE "notification_rules" DROP COLUMN "tag_name"`);
      await queryRunner.query(`ALTER TABLE "notification_rules" DROP COLUMN "target_type"`);
    });
  }

  private async withBoundedLockWait(
    queryRunner: QueryRunner,
    change: () => Promise<void>,
  ): Promise<void> {
    if (queryRunner.isTransactionActive) {
      await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
      await change();
      return;
    }
    await queryRunner.query(`SET lock_timeout = '5s'`);
    try {
      await change();
    } finally {
      await queryRunner.query(`RESET lock_timeout`);
    }
  }
}
