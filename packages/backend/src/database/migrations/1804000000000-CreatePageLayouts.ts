import { MigrationInterface, QueryRunner } from 'typeorm';

/** What a tenant arranged on a dashboard page: block order, widths, hidden blocks (see page-layout.entity.ts). */
export class CreatePageLayouts1804000000000 implements MigrationInterface {
  name = 'CreatePageLayouts1804000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "page_layouts" (
        "tenant_id" character varying NOT NULL,
        "page" character varying(20) NOT NULL,
        "blocks" jsonb NOT NULL,
        "hidden" jsonb NOT NULL DEFAULT '[]',
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_page_layouts" PRIMARY KEY ("tenant_id", "page"),
        CONSTRAINT "FK_page_layouts_tenant" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "page_layouts"`);
  }
}
