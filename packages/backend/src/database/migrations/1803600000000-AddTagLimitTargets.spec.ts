import { QueryRunner } from 'typeorm';
import { AddTagLimitTargets1803600000000 } from './1803600000000-AddTagLimitTargets';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('AddTagLimitTargets1803600000000', () => {
  it('up adds the target columns, the check, the tag index and target_tag', async () => {
    const { runner, queries } = fakeRunner();
    await new AddTagLimitTargets1803600000000().up(runner);
    expect(queries).toHaveLength(9);
    expect(queries[0]).toBe(
      `ALTER TABLE "notification_rules" ADD COLUMN "target_type" varchar(8) NOT NULL DEFAULT 'agent'`,
    );
    expect(queries[1]).toContain('"tag_name" varchar(40)');
    expect(queries[2]).toContain('"tag_value" varchar(100)');
    expect(queries[3]).toContain('ALTER COLUMN "agent_id" DROP NOT NULL');
    expect(queries[4]).toContain('ALTER COLUMN "agent_name" DROP NOT NULL');
    expect(queries[5]).toContain('"CHK_notification_rules_target" CHECK');
    expect(queries[5]).toContain(`"target_type" = 'agent' AND "agent_id" IS NOT NULL`);
    expect(queries[5]).toContain(`"target_type" = 'tag' AND "agent_id" IS NULL`);
    expect(queries[6]).toBe(
      `CREATE INDEX "IDX_notification_rules_tag" ON "notification_rules" ("tenant_id", "tag_name", "tag_value") WHERE "target_type" = 'tag'`,
    );
    expect(queries[7]).toBe(
      `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" DROP NOT NULL`,
    );
    expect(queries[8]).toBe(`ALTER TABLE "notification_logs" ADD COLUMN "target_tag" varchar(150)`);
  });

  it('down deletes the tag rules and their logs first, then reverses each statement', async () => {
    const { runner, queries } = fakeRunner();
    await new AddTagLimitTargets1803600000000().down(runner);
    expect(queries[0]).toContain('DELETE FROM "notification_logs"');
    expect(queries[0]).toContain(`"target_type" = 'tag'`);
    expect(queries[1]).toBe(`DELETE FROM "notification_rules" WHERE "target_type" = 'tag'`);
    // Orphan logs of rules deleted earlier have no agent_name either.
    expect(queries[2]).toBe(`DELETE FROM "notification_logs" WHERE "agent_name" IS NULL`);
    expect(queries.slice(3)).toEqual([
      `ALTER TABLE "notification_logs" DROP COLUMN "target_tag"`,
      `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" SET NOT NULL`,
      `DROP INDEX "IDX_notification_rules_tag"`,
      `ALTER TABLE "notification_rules" DROP CONSTRAINT "CHK_notification_rules_target"`,
      `ALTER TABLE "notification_rules" ALTER COLUMN "agent_name" SET NOT NULL`,
      `ALTER TABLE "notification_rules" ALTER COLUMN "agent_id" SET NOT NULL`,
      `ALTER TABLE "notification_rules" DROP COLUMN "tag_value"`,
      `ALTER TABLE "notification_rules" DROP COLUMN "tag_name"`,
      `ALTER TABLE "notification_rules" DROP COLUMN "target_type"`,
    ]);
  });
});
