import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Remembers whether a key ever carried a label pair (LEAD-D23), so the label
 * page claims a header source only for a pair no key ever carried. A key write
 * sets `key_carried` to true and a request header writes false; it never goes
 * back from true. Existing pairs that a key carries now, live or deleted, are
 * true. The others stay NULL: whether a key carried them before is unknown.
 */
export class TrackKeyLabelPairs1803800000000 implements MigrationInterface {
  name = 'TrackKeyLabelPairs1803800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tenant_labels" ADD COLUMN IF NOT EXISTS "key_carried" boolean`,
    );
    await queryRunner.query(
      `UPDATE "tenant_labels" t SET "key_carried" = true
       WHERE EXISTS (
         SELECT 1 FROM "agents" a
         WHERE a."tenant_id" = t."tenant_id"
           AND a."labels" @> jsonb_build_object(t."name", t."value")
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "tenant_labels" DROP COLUMN IF EXISTS "key_carried"`);
  }
}
