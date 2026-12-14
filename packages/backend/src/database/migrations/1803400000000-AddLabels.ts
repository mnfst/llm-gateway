import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Labels on keys (Spec 01). A key carries free `name: value` pairs and a
 * restriction map; each Manifest Request and Provider Attempt stores the
 * labels it carried at ingress; `tenant_labels` remembers every pair a tenant
 * has used, for suggestions and the label list.
 *
 * ADD COLUMN with a constant default does not rewrite the table on Postgres 11+,
 * so this is instant whatever the size of agent_messages. Past rows read '{}'
 * and fall under "no label".
 */
export class AddLabels1803400000000 implements MigrationInterface {
  name = 'AddLabels1803400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "allowed_labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "requests" ADD COLUMN IF NOT EXISTS "labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "tenant_labels" (
        "tenant_id" character varying NOT NULL,
        "name" character varying(40) NOT NULL,
        "value" character varying(100) NOT NULL,
        "first_seen_at" TIMESTAMP NOT NULL DEFAULT now(),
        "last_seen_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_tenant_labels" PRIMARY KEY ("tenant_id", "name", "value"),
        CONSTRAINT "FK_tenant_labels_tenant"
          FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "tenant_labels"`);
    await queryRunner.query(`ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "labels"`);
    await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN IF EXISTS "labels"`);
    await queryRunner.query(`ALTER TABLE "agents" DROP COLUMN IF EXISTS "allowed_labels"`);
    await queryRunner.query(`ALTER TABLE "agents" DROP COLUMN IF EXISTS "labels"`);
  }
}
