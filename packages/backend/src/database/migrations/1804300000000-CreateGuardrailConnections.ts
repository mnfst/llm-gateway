import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Guardrails from the market that a tenant connected: the provider, its
 * settings and its encrypted API key.
 */
export class CreateGuardrailConnections1804300000000 implements MigrationInterface {
  name = 'CreateGuardrailConnections1804300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "guardrail_connections" (
        "id" character varying NOT NULL,
        "tenant_id" character varying NOT NULL,
        "provider" character varying NOT NULL,
        "name" character varying NOT NULL,
        "settings" jsonb NOT NULL DEFAULT '{}',
        "api_key_encrypted" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_guardrail_connections" PRIMARY KEY ("id")
      )
    `);
    // Every read is scoped by tenant.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_guardrail_connections_tenant" ON "guardrail_connections" ("tenant_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "guardrail_connections"`);
  }
}
