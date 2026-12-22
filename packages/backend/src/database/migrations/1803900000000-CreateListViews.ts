import { MigrationInterface, QueryRunner } from 'typeorm';

/** What a tenant arranged on a dashboard list: column order, headings, hidden columns (see list-view.entity.ts). */
export class CreateListViews1803900000000 implements MigrationInterface {
  name = 'CreateListViews1803900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "list_views" (
        "tenant_id" character varying NOT NULL,
        "list" character varying(20) NOT NULL,
        "columns" jsonb NOT NULL,
        "hidden" jsonb NOT NULL DEFAULT '[]',
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_list_views" PRIMARY KEY ("tenant_id", "list"),
        CONSTRAINT "FK_list_views_tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "list_views"`);
  }
}
