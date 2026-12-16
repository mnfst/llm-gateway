import { QueryRunner } from 'typeorm';
import { TrackKeyLabelPairs1803800000000 } from './1803800000000-TrackKeyLabelPairs';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
      return [];
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('TrackKeyLabelPairs1803800000000', () => {
  it('up adds a nullable key_carried column and marks the pairs a key carries now', async () => {
    const { runner, queries } = fakeRunner();
    await new TrackKeyLabelPairs1803800000000().up(runner);
    expect(queries).toHaveLength(2);
    const [add, backfill] = queries;
    expect(add).toBe(`ALTER TABLE "tenant_labels" ADD COLUMN IF NOT EXISTS "key_carried" boolean`);
    expect(backfill).toContain(`UPDATE "tenant_labels" t SET "key_carried" = true`);
    expect(backfill).toContain(`a."labels" @> jsonb_build_object(t."name", t."value")`);
    // Deleted and Playground keys count: any key that carries the pair.
    expect(backfill).not.toContain('deleted_at');
    expect(backfill).not.toContain('is_playground');
  });

  it('down drops the column', async () => {
    const { runner, queries } = fakeRunner();
    await new TrackKeyLabelPairs1803800000000().down(runner);
    expect(queries).toEqual([`ALTER TABLE "tenant_labels" DROP COLUMN IF EXISTS "key_carried"`]);
  });
});
