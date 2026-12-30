import { MigrationInterface, QueryRunner } from 'typeorm';

/** The last model catalog the install applied, read back at startup (see model-catalog-snapshot.entity.ts). */
export class CreateModelCatalogSnapshots1804600000000 implements MigrationInterface {
  name = 'CreateModelCatalogSnapshots1804600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "model_catalog_snapshots" (
        "id" character varying NOT NULL,
        "url" character varying NOT NULL,
        "body" bytea NOT NULL,
        "signature" character varying NOT NULL,
        "etag" character varying,
        "saved_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_model_catalog_snapshots" PRIMARY KEY ("id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "model_catalog_snapshots"`);
  }
}
