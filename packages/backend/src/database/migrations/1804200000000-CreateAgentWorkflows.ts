import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Request workflows (proof of concept): the graph of steps of each key, and
 * the path each request took through it.
 */
export class CreateAgentWorkflows1804200000000 implements MigrationInterface {
  name = 'CreateAgentWorkflows1804200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "agent_workflows" (
        "agent_id" character varying NOT NULL,
        "tenant_id" character varying NOT NULL,
        "enabled" boolean NOT NULL DEFAULT false,
        "definition" jsonb NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_agent_workflows" PRIMARY KEY ("agent_id")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "workflow_runs" (
        "id" character varying NOT NULL,
        "tenant_id" character varying NOT NULL,
        "agent_id" character varying NOT NULL,
        "request_id" character varying,
        "result" jsonb NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_workflow_runs" PRIMARY KEY ("id")
      )
    `);
    // The dashboard lists a key's newest runs, and pruning keeps the newest.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_workflow_runs_agent_created_at" ON "workflow_runs" ("agent_id", "created_at")`,
    );
    // The request panel reads the steps of one request.
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_workflow_runs_request" ON "workflow_runs" ("request_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "workflow_runs"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "agent_workflows"`);
  }
}
