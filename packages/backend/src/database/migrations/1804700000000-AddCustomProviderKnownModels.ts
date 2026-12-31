import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What a custom provider's server listed so far, so that only models it adds
 * later join the list. NULL until the server has been read once.
 */
export class AddCustomProviderKnownModels1804700000000 implements MigrationInterface {
  name = 'AddCustomProviderKnownModels1804700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "custom_providers" ADD COLUMN IF NOT EXISTS "known_models" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "custom_providers" DROP COLUMN IF EXISTS "known_models"`);
  }
}
