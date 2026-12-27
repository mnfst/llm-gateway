import { QueryRunner } from 'typeorm';
import { ForgetUnusedTenantTags1803700000000 } from './1803700000000-ForgetUnusedTenantTags';

describe('ForgetUnusedTenantTags1803700000000', () => {
  it('up deletes the pairs no key, tag limit or request uses, in one statement', async () => {
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
      },
    } as unknown as QueryRunner;
    await new ForgetUnusedTenantTags1803700000000().up(runner);
    expect(queries).toHaveLength(1);
    const [sql] = queries;
    expect(sql).toContain('DELETE FROM "tenant_tags" t');
    expect(sql).toContain('a."deleted_at" IS NULL');
    expect(sql).toContain('a."is_playground" = false');
    expect(sql).toContain(`nr."target_type" = 'tag'`);
    expect(sql).toContain(`r."tags" <> '{}'::jsonb`);
    expect(sql.match(/jsonb_build_object\(t\."name", t\."value"\)/g)).toHaveLength(2);
  });

  it('down restores nothing', async () => {
    const runner = { query: jest.fn() } as unknown as QueryRunner;
    await new ForgetUnusedTenantTags1803700000000().down();
    expect(runner.query).not.toHaveBeenCalled();
  });
});
