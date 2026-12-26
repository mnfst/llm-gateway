import { QueryRunner } from 'typeorm';
import { CreateListViews1803900000000 } from './1803900000000-CreateListViews';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('CreateListViews1803900000000', () => {
  it('up creates the table, keyed by tenant and list, deleted with its tenant', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateListViews1803900000000().up(runner);
    const sql = queries.join(' ');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "list_views"');
    expect(sql).toContain('"columns" jsonb NOT NULL');
    expect(sql).toContain(`"hidden" jsonb NOT NULL DEFAULT '[]'`);
    expect(sql).toContain('PRIMARY KEY ("tenant_id", "list")');
    expect(sql).toContain('REFERENCES "tenants"("id") ON DELETE CASCADE');
  });

  it('down drops the table', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateListViews1803900000000().down(runner);
    expect(queries).toEqual([`DROP TABLE IF EXISTS "list_views"`]);
  });
});
