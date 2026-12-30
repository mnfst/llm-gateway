import { QueryRunner } from 'typeorm';
import { CreateWorkflowReviews1804500000000 } from './1804500000000-CreateWorkflowReviews';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql.replace(/\s+/g, ' ').trim());
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('CreateWorkflowReviews1804500000000', () => {
  it('carries its own name', () => {
    expect(new CreateWorkflowReviews1804500000000().name).toBe(
      'CreateWorkflowReviews1804500000000',
    );
  });

  it('up creates the table once, with the answer as a nullable text', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateWorkflowReviews1804500000000().up(runner);
    expect(queries).toHaveLength(4);
    expect(queries[0]).toMatch(/^CREATE TABLE IF NOT EXISTS "workflow_reviews" \(/);
    for (const column of [
      `"id" character varying NOT NULL`,
      `"tenant_id" character varying NOT NULL`,
      `"agent_id" character varying NOT NULL`,
      `"request_id" character varying,`,
      `"node_id" character varying NOT NULL`,
      `"status" character varying NOT NULL DEFAULT 'pending'`,
      `"api_mode" character varying NOT NULL`,
      `"answer_encrypted" text,`,
      `"chars" integer NOT NULL DEFAULT 0`,
      `"decided_by_user_id" character varying,`,
      `"decided_at" TIMESTAMP,`,
      `"created_at" TIMESTAMP NOT NULL DEFAULT now()`,
      `CONSTRAINT "PK_workflow_reviews" PRIMARY KEY ("id")`,
    ]) {
      expect(queries[0]).toContain(column);
    }
  });

  it('up ties a review to its key, so deleting the key deletes its reviews', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateWorkflowReviews1804500000000().up(runner);
    expect(queries[0]).toContain(
      `CONSTRAINT "FK_workflow_reviews_agent" FOREIGN KEY ("agent_id") ` +
        `REFERENCES "agents"("id") ON DELETE CASCADE`,
    );
  });

  it('up indexes the reviews for the list, the foreign key and the retention job', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateWorkflowReviews1804500000000().up(runner);
    expect(queries.slice(1)).toEqual([
      'CREATE INDEX IF NOT EXISTS "IDX_workflow_reviews_tenant_status_created_at" ' +
        'ON "workflow_reviews" ("tenant_id", "status", "created_at")',
      'CREATE INDEX IF NOT EXISTS "IDX_workflow_reviews_agent" ON "workflow_reviews" ("agent_id")',
      'CREATE INDEX IF NOT EXISTS "IDX_workflow_reviews_created_at" ' +
        'ON "workflow_reviews" ("created_at")',
    ]);
  });

  it('down drops the table, and its indexes and key with it', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateWorkflowReviews1804500000000().down(runner);
    expect(queries).toEqual(['DROP TABLE IF EXISTS "workflow_reviews"']);
  });
});
