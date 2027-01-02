import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When a subscription sign-in last failed to refresh. The dashboard warns
 * about a connection while this is later than `updated_at`, which every
 * credential write moves forward. NULL until a refresh fails.
 */
export class AddTenantProviderCredentialsFailedAt1804800000000 implements MigrationInterface {
  name = 'AddTenantProviderCredentialsFailedAt1804800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tenant_providers" ADD COLUMN IF NOT EXISTS "credentials_failed_at" timestamp`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "tenant_providers" DROP COLUMN IF EXISTS "credentials_failed_at"`,
    );
  }
}
