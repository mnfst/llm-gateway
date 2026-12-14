import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Per-connection model allowlist. NULL means every discovered model is
 * offered (the behavior before this column existed). A JSON array of model
 * ids limits the harness pickers, /v1/models and Auto routing to those ids;
 * models a refresh adds stay out until the user picks them.
 */
export class AddProviderModelAllowlist1803700000000 implements MigrationInterface {
  name = 'AddProviderModelAllowlist1803700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(
      `ALTER TABLE "tenant_providers" ADD COLUMN IF NOT EXISTS "model_allowlist" text`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    await queryRunner.query(
      `ALTER TABLE "tenant_providers" DROP COLUMN IF EXISTS "model_allowlist"`,
    );
  }
}
