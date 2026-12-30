import { MigrationInterface, QueryRunner } from 'typeorm';

interface OwnerKey {
  name: string;
  table: string;
  column: string;
  owner: string;
}

/** `agents.id` and `tenants.id` are `character varying`, like these columns. */
const OWNER_KEYS: OwnerKey[] = [
  {
    name: 'FK_agent_workflows_agent',
    table: 'agent_workflows',
    column: 'agent_id',
    owner: 'agents',
  },
  { name: 'FK_workflow_runs_agent', table: 'workflow_runs', column: 'agent_id', owner: 'agents' },
  {
    name: 'FK_guardrail_connections_tenant',
    table: 'guardrail_connections',
    column: 'tenant_id',
    owner: 'tenants',
  },
];

const CREATED_AT_INDEX = 'IDX_workflow_runs_created_at';

/**
 * Ties the workflow tables to their owner: a workflow and its runs go with
 * their key, a guardrail connection with its tenant. A key is soft-deleted
 * (`agents.deleted_at`), so its workflow and its runs stay until the row of
 * the key itself is deleted, with its tenant.
 *
 * Rows whose owner is already gone are deleted first, or the keys could not
 * be created. Nothing can reach them: every read goes through the key or the
 * tenant.
 *
 * Also indexes `workflow_runs.created_at`: the retention job and the usage
 * report read the runs by age alone. `IDX_workflow_runs_request` (migration
 * 1804200000000) already serves the read of one request's run.
 */
export class AddWorkflowForeignKeys1804400000000 implements MigrationInterface {
  name = 'AddWorkflowForeignKeys1804400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const key of OWNER_KEYS) {
      await queryRunner.query(`
        DELETE FROM "${key.table}" child
        WHERE NOT EXISTS (
          SELECT 1 FROM "${key.owner}" owner WHERE owner."id" = child."${key.column}"
        )
      `);
      // ADD CONSTRAINT has no IF NOT EXISTS.
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = '${key.name}'
              AND conrelid = '${key.table}'::regclass
          ) THEN
            ALTER TABLE "${key.table}"
              ADD CONSTRAINT "${key.name}"
              FOREIGN KEY ("${key.column}") REFERENCES "${key.owner}"("id")
              ON DELETE CASCADE;
          END IF;
        END $$
      `);
    }
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "${CREATED_AT_INDEX}" ON "workflow_runs" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "${CREATED_AT_INDEX}"`);
    for (const key of [...OWNER_KEYS].reverse()) {
      await queryRunner.query(`ALTER TABLE "${key.table}" DROP CONSTRAINT IF EXISTS "${key.name}"`);
    }
    // The orphan rows deleted in up() are not restored: their owner is gone.
  }
}
