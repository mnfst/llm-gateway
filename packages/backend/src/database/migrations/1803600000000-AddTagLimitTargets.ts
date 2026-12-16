import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Limits per tag (Spec 01, C6). A notification rule targets one key
 * (target_type 'agent', every rule written before this migration) or one tag
 * pair (target_type 'tag'). The CHECK keeps each rule on exactly one target.
 *
 * Every ADD COLUMN has a constant default or none, so Postgres rewrites no
 * table. Existing rules read target_type 'agent' and keep blocking as before.
 */
export class AddTagLimitTargets1803600000000 implements MigrationInterface {
  name = 'AddTagLimitTargets1803600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notification_rules" ADD COLUMN "target_type" varchar(8) NOT NULL DEFAULT 'agent'`,
    );
    await queryRunner.query(`ALTER TABLE "notification_rules" ADD COLUMN "tag_name" varchar(40)`);
    await queryRunner.query(`ALTER TABLE "notification_rules" ADD COLUMN "tag_value" varchar(100)`);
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
    await queryRunner.query(`ALTER TABLE "notification_logs" ADD COLUMN "target_tag" varchar(150)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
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
  }
}
