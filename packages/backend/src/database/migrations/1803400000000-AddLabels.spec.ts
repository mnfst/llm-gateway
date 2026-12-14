import { QueryRunner } from 'typeorm';
import { AddLabels1803400000000 } from './1803400000000-AddLabels';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('AddLabels1803400000000', () => {
  it('up adds the four labels columns with an empty default and the tenant_labels table', async () => {
    const { runner, queries } = fakeRunner();
    await new AddLabels1803400000000().up(runner);
    expect(queries.slice(0, 4)).toEqual([
      `ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "allowed_labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE "requests" ADD COLUMN IF NOT EXISTS "labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE "agent_messages" ADD COLUMN IF NOT EXISTS "labels" jsonb NOT NULL DEFAULT '{}'::jsonb`,
    ]);
    const table = queries[4]!;
    expect(table).toContain('CREATE TABLE IF NOT EXISTS "tenant_labels"');
    expect(table).toContain('"name" character varying(40) NOT NULL');
    expect(table).toContain('"value" character varying(100) NOT NULL');
    expect(table).toContain('"first_seen_at" TIMESTAMP NOT NULL DEFAULT now()');
    expect(table).toContain('"last_seen_at" TIMESTAMP NOT NULL DEFAULT now()');
    expect(table).toContain('PRIMARY KEY ("tenant_id", "name", "value")');
    expect(table).toContain('REFERENCES "tenants"("id") ON DELETE CASCADE');
    expect(table).not.toMatch(/WITH TIME ZONE/i);
  });

  it('down drops the table, then the four columns', async () => {
    const { runner, queries } = fakeRunner();
    await new AddLabels1803400000000().down(runner);
    expect(queries).toEqual([
      `DROP TABLE IF EXISTS "tenant_labels"`,
      `ALTER TABLE "agent_messages" DROP COLUMN IF EXISTS "labels"`,
      `ALTER TABLE "requests" DROP COLUMN IF EXISTS "labels"`,
      `ALTER TABLE "agents" DROP COLUMN IF EXISTS "allowed_labels"`,
      `ALTER TABLE "agents" DROP COLUMN IF EXISTS "labels"`,
    ]);
  });
});
