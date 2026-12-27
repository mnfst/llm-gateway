import { LiftCustomProvidersToUserLevel1791200000000 } from './1791200000000-LiftCustomProvidersToUserLevel';

describe('LiftCustomProvidersToUserLevel1791200000000', () => {
  const migration = new LiftCustomProvidersToUserLevel1791200000000();
  const queries: string[] = [];
  const queryRunner = { query: jest.fn(async (sql: string) => queries.push(sql)) } as never;

  beforeEach(() => {
    queries.length = 0;
    (queryRunner as { query: jest.Mock }).query.mockClear();
  });

  it('backfills all-agent grants for existing custom providers', async () => {
    await migration.up(queryRunner);
    const backfill = queries.find(
      (q) => q.includes('INSERT INTO "agent_provider_access"') && q.includes("LIKE 'custom:%'"),
    );
    expect(backfill).toBeDefined();
    expect(backfill).toContain('ON CONFLICT DO NOTHING');
    expect(backfill).toContain('JOIN "agents" a');
    expect(backfill).toContain('a."deleted_at" IS NULL');
  });

  it('down restores agent_id from the companion grant and never deletes a custom_providers row', async () => {
    await migration.down(queryRunner);
    expect(
      queries.some(
        (q) =>
          q.includes('UPDATE "custom_providers"') &&
          q.includes("'custom:' || cp.") &&
          q.includes('"agent_provider_access"'),
      ),
    ).toBe(true);
    expect(queries.some((q) => /DELETE\s+FROM\s+"custom_providers"/i.test(q))).toBe(false);
  });
});
