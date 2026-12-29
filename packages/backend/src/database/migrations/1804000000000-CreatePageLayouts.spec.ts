import { QueryRunner } from 'typeorm';
import { CreatePageLayouts1804000000000 } from './1804000000000-CreatePageLayouts';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('CreatePageLayouts1804000000000', () => {
  it('up creates the table, keyed by tenant and page, deleted with its tenant', async () => {
    const { runner, queries } = fakeRunner();
    await new CreatePageLayouts1804000000000().up(runner);
    const sql = queries.join(' ');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "page_layouts"');
    expect(sql).toContain('"blocks" jsonb NOT NULL');
    expect(sql).toContain(`"hidden" jsonb NOT NULL DEFAULT '[]'`);
    expect(sql).toContain('PRIMARY KEY ("tenant_id", "page")');
    expect(sql).toContain('REFERENCES "tenants"("id") ON DELETE CASCADE');
  });

  it('down drops the table', async () => {
    const { runner, queries } = fakeRunner();
    await new CreatePageLayouts1804000000000().down(runner);
    expect(queries).toEqual([`DROP TABLE IF EXISTS "page_layouts"`]);
  });
});
