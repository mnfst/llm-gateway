import { AddCustomProviderRemovedAt1804400000000 } from './1804400000000-AddCustomProviderRemovedAt';

describe('AddCustomProviderRemovedAt1804400000000', () => {
  const run = async (way: 'up' | 'down') => {
    const queries: string[] = [];
    const runner = { query: jest.fn(async (sql: string) => void queries.push(sql)) };
    await new AddCustomProviderRemovedAt1804400000000()[way](runner as never);
    return queries;
  };

  it('frees the name and alias of a removed custom provider', async () => {
    const queries = await run('up');
    expect(queries[0]).toContain('ADD COLUMN "removed_at"');
    expect(
      queries.filter((sql) => sql.includes('WHERE') && sql.includes('"removed_at" IS NULL')),
    ).toHaveLength(2);
  });

  it('gives a removed row a name of its own before the old indexes come back', async () => {
    const queries = await run('down');
    expect(queries[0]).toContain(`"name" = "name" || ' (' || "id" || ')'`);
    expect(queries.at(-1)).toContain('DROP COLUMN "removed_at"');
  });
});
