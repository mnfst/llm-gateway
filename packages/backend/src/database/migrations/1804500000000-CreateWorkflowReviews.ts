import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The answers a workflow step held back for a person: one row per held
 * answer, stored encrypted, with what was decided. A review goes with its key
 * (`agents.id` is `character varying`, like `agent_id` here).
 */
export class CreateWorkflowReviews1804500000000 implements MigrationInterface {
  name = 'CreateWorkflowReviews1804500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "workflow_reviews" (
        "id" character varying NOT NULL,
        "tenant_id" character varying NOT NULL,
        "agent_id" character varying NOT NULL,
        "request_id" character varying,
        "node_id" character varying NOT NULL,
        "status" character varying NOT NULL DEFAULT 'pending',
        "api_mode" character varying NOT NULL,
        "answer_encrypted" text,
        "chars" integer NOT NULL DEFAULT 0,
        "decided_by_user_id" character varying,
        "decided_at" TIMESTAMP,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_workflow_reviews" PRIMARY KEY ("id"),
        CONSTRAINT "FK_workflow_reviews_agent" FOREIGN KEY ("agent_id")
          REFERENCES "agents"("id") ON DELETE CASCADE
      )
    `);
    // The dashboard lists an account's reviews by status, newest first, and
    // counts the ones waiting before it keeps another.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_workflow_reviews_tenant_status_created_at" ON "workflow_reviews" ("tenant_id", "status", "created_at")`,
    );
    // The foreign key: deleting a key deletes its reviews.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_workflow_reviews_agent" ON "workflow_reviews" ("agent_id")`,
    );
    // The retention job reads the reviews by age alone.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_workflow_reviews_created_at" ON "workflow_reviews" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "workflow_reviews"`);
  }
}
