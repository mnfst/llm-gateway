import { QueryRunner } from 'typeorm';
import { AddWorkflowForeignKeys1804400000000 } from './1804400000000-AddWorkflowForeignKeys';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql.replace(/\s+/g, ' ').trim());
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('AddWorkflowForeignKeys1804400000000', () => {
  it.each([
    ['agent_workflows', 'agent_id', 'agents', 'FK_agent_workflows_agent', 0],
    ['workflow_runs', 'agent_id', 'agents', 'FK_workflow_runs_agent', 2],
    ['guardrail_connections', 'tenant_id', 'tenants', 'FK_guardrail_connections_tenant', 4],
  ])(
    'up deletes the %s rows without an owner, then ties %s to %s',
    async (table, column, owner, name, at) => {
      const { runner, queries } = fakeRunner();
      await new AddWorkflowForeignKeys1804400000000().up(runner);
      expect(queries[at]).toBe(
        `DELETE FROM "${table}" child WHERE NOT EXISTS ( ` +
          `SELECT 1 FROM "${owner}" owner WHERE owner."id" = child."${column}" )`,
      );
      expect(queries[at + 1]).toContain(
        `IF NOT EXISTS ( SELECT 1 FROM pg_constraint WHERE conname = '${name}' ` +
          `AND conrelid = '${table}'::regclass )`,
      );
      expect(queries[at + 1]).toContain(
        `ALTER TABLE "${table}" ADD CONSTRAINT "${name}" ` +
          `FOREIGN KEY ("${column}") REFERENCES "${owner}"("id") ON DELETE CASCADE;`,
      );
    },
  );

  it('up indexes the runs by age, last', async () => {
    const { runner, queries } = fakeRunner();
    await new AddWorkflowForeignKeys1804400000000().up(runner);
    expect(queries).toHaveLength(7);
    expect(queries[6]).toBe(
      'CREATE INDEX IF NOT EXISTS "IDX_workflow_runs_created_at" ON "workflow_runs" ("created_at")',
    );
  });

  it('down drops the index and the three keys', async () => {
    const { runner, queries } = fakeRunner();
    await new AddWorkflowForeignKeys1804400000000().down(runner);
    expect(queries).toEqual([
      'DROP INDEX IF EXISTS "IDX_workflow_runs_created_at"',
      'ALTER TABLE "guardrail_connections" DROP CONSTRAINT IF EXISTS "FK_guardrail_connections_tenant"',
      'ALTER TABLE "workflow_runs" DROP CONSTRAINT IF EXISTS "FK_workflow_runs_agent"',
      'ALTER TABLE "agent_workflows" DROP CONSTRAINT IF EXISTS "FK_agent_workflows_agent"',
    ]);
  });
});
