import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tags on keys (Spec 01). A key carries free `name: value` pairs; each
 * Manifest Request and Provider Attempt stores the tags its key carried at
 * ingress; `tenant_tags` remembers every pair a tenant has put on a key, for
 * suggestions and the tag list.
 *
 * ADD COLUMN with a constant default does not rewrite the table on Postgres 11+,
 * so this is instant whatever the size of agent_messages. Past rows read '{}'
 * and fall under "no tag". It still needs an ACCESS EXCLUSIVE lock for a
 * moment: lock_timeout makes it fail fast, rather than queue every proxy
 * write behind it, when a long query already holds the table.
 */
export class AddTags1803400000000 implements MigrationInterface {
  name = 'AddTags1803400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.withBoundedLockWait(queryRunner, async () => {
      // First, so the lock it takes on tenants (for the foreign key) is never
      // awaited while the hot tables below are already locked.
      await queryRunner.query(`
        CREATE TABLE IF NOT EXISTS "tenant_tags" (
          "tenant_id" character varying NOT NULL,
          "name" character varying(40) NOT NULL,
          "value" character varying(100) NOT NULL,
          "first_seen_at" TIMESTAMP NOT NULL DEFAULT now(),
          "last_seen_at" TIMESTAMP NOT NULL DEFAULT now(),
          CONSTRAINT "PK_tenant_tags" PRIMARY KEY ("tenant_id", "name", "value"),
          CONSTRAINT "FK_tenant_tags_tenant"
            FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE
        )
      `);
      await queryRunner.query(
        `ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '{}'::jsonb`,
      );
      await queryRunner.query(
        `ALTER TABLE "requests" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '{}'::jsonb`,
      );
      await queryRunner.query(
        `ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '{}'::jsonb`,
      );
    });
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "tenant_tags"`);
    await this.withBoundedLockWait(queryRunner, async () => {
      await queryRunner.query(`ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "tags"`);
      await queryRunner.query(`ALTER TABLE "requests" DROP COLUMN IF EXISTS "tags"`);
      await queryRunner.query(`ALTER TABLE "agents" DROP COLUMN IF EXISTS "tags"`);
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
