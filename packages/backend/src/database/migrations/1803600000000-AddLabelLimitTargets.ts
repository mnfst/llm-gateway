import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Limits per label (Spec 01, C6). A notification rule targets one key
 * (target_type 'agent', every rule written before this migration) or one label
 * pair (target_type 'label'). The CHECK keeps each rule on exactly one target.
 *
 * Every ADD COLUMN has a constant default or none, so Postgres rewrites no
 * table. Existing rules read target_type 'agent' and keep blocking as before.
 */
export class AddLabelLimitTargets1803600000000 implements MigrationInterface {
  name = 'AddLabelLimitTargets1803600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notification_rules" ADD COLUMN "target_type" varchar(8) NOT NULL DEFAULT 'agent'`,
    );
    await queryRunner.query(`ALTER TABLE "notification_rules" ADD COLUMN "label_name" varchar(40)`);
    await queryRunner.query(
      `ALTER TABLE "notification_rules" ADD COLUMN "label_value" varchar(100)`,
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
          AND "label_name" IS NULL AND "label_value" IS NULL)
        OR ("target_type" = 'label' AND "agent_id" IS NULL AND "agent_name" IS NULL
          AND "label_name" IS NOT NULL AND "label_value" IS NOT NULL)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_notification_rules_label" ON "notification_rules" ("tenant_id", "label_name", "label_value") WHERE "target_type" = 'label'`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_logs" ADD COLUMN "target_label" varchar(150)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "notification_logs" WHERE "rule_id" IN (SELECT "id" FROM "notification_rules" WHERE "target_type" = 'label')`,
    );
    await queryRunner.query(`DELETE FROM "notification_rules" WHERE "target_type" = 'label'`);
    await queryRunner.query(`ALTER TABLE "notification_logs" DROP COLUMN "target_label"`);
    await queryRunner.query(
      `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" SET NOT NULL`,
    );
    await queryRunner.query(`DROP INDEX "IDX_notification_rules_label"`);
    await queryRunner.query(
      `ALTER TABLE "notification_rules" DROP CONSTRAINT "CHK_notification_rules_target"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_rules" ALTER COLUMN "agent_name" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_rules" ALTER COLUMN "agent_id" SET NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "notification_rules" DROP COLUMN "label_value"`);
    await queryRunner.query(`ALTER TABLE "notification_rules" DROP COLUMN "label_name"`);
    await queryRunner.query(`ALTER TABLE "notification_rules" DROP COLUMN "target_type"`);
  }
}
