import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Links a custom provider to the model catalog provider it was connected
 * from. A linked provider's model list follows the catalog instead of being
 * typed in by hand (see model-catalog/catalog-custom-provider-sync.service.ts).
 */
export class AddCustomProviderCatalogLink1803900000000 implements MigrationInterface {
  name = 'AddCustomProviderCatalogLink1803900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "custom_providers" ADD COLUMN IF NOT EXISTS "catalog_provider_id" character varying`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "custom_providers" DROP COLUMN IF EXISTS "catalog_provider_id"`,
    );
  }
}
