import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Forgets the tag pairs nothing uses. The first release of tags remembered
 * every pair ever put on a key, so a typo fixed seconds later stayed in the
 * tag list, the filters and the suggestions for good. A pair is now kept
 * while a live, non-Playground key carries it, a tag limit targets it, or a
 * request carried it (TenantTagsService.forgetUnused applies the same rule
 * on every write). On an install that never ran that release, every pair is
 * in use and this deletes nothing.
 */
export class ForgetUnusedTenantTags1803700000000 implements MigrationInterface {
  name = 'ForgetUnusedTenantTags1803700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "tenant_tags" t
      WHERE NOT EXISTS (SELECT 1 FROM "agents" a
                        WHERE a."tenant_id" = t."tenant_id" AND a."deleted_at" IS NULL
                          AND a."is_playground" = false
                          AND a."tags" @> jsonb_build_object(t."name", t."value"))
        AND NOT EXISTS (SELECT 1 FROM "notification_rules" nr
                        WHERE nr."tenant_id" = t."tenant_id" AND nr."target_type" = 'tag'
                          AND nr."tag_name" = t."name" AND nr."tag_value" = t."value")
        AND NOT EXISTS (SELECT 1 FROM "requests" r
                        WHERE r."tenant_id" = t."tenant_id" AND r."tags" <> '{}'::jsonb
                          AND r."tags" @> jsonb_build_object(t."name", t."value"))
    `);
  }

  public async down(): Promise<void> {
    // No rollback: a forgotten pair was used by no key, limit or request.
  }
}
