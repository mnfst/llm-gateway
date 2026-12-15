import { QueryRunner } from 'typeorm';
import { AddLabelLimitTargets1803600000000 } from './1803600000000-AddLabelLimitTargets';

function fakeRunner(): { runner: QueryRunner; queries: string[] } {
  const queries: string[] = [];
  const runner = {
    query: async (sql: string) => {
      queries.push(sql);
    },
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('AddLabelLimitTargets1803600000000', () => {
  it('up adds the target columns, the check, the label index and target_label', async () => {
    const { runner, queries } = fakeRunner();
    await new AddLabelLimitTargets1803600000000().up(runner);
    expect(queries).toHaveLength(9);
    expect(queries[0]).toBe(
      `ALTER TABLE "notification_rules" ADD COLUMN "target_type" varchar(8) NOT NULL DEFAULT 'agent'`,
    );
    expect(queries[1]).toContain('"label_name" varchar(40)');
    expect(queries[2]).toContain('"label_value" varchar(100)');
    expect(queries[3]).toContain('ALTER COLUMN "agent_id" DROP NOT NULL');
    expect(queries[4]).toContain('ALTER COLUMN "agent_name" DROP NOT NULL');
    expect(queries[5]).toContain('"CHK_notification_rules_target" CHECK');
    expect(queries[5]).toContain(`"target_type" = 'agent' AND "agent_id" IS NOT NULL`);
    expect(queries[5]).toContain(`"target_type" = 'label' AND "agent_id" IS NULL`);
    expect(queries[6]).toBe(
      `CREATE INDEX "IDX_notification_rules_label" ON "notification_rules" ("tenant_id", "label_name", "label_value") WHERE "target_type" = 'label'`,
    );
    expect(queries[7]).toBe(
      `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" DROP NOT NULL`,
    );
    expect(queries[8]).toBe(
      `ALTER TABLE "notification_logs" ADD COLUMN "target_label" varchar(150)`,
    );
  });

  it('down deletes the label rules and their logs first, then reverses each statement', async () => {
    const { runner, queries } = fakeRunner();
    await new AddLabelLimitTargets1803600000000().down(runner);
    expect(queries[0]).toContain('DELETE FROM "notification_logs"');
    expect(queries[0]).toContain(`"target_type" = 'label'`);
    expect(queries[1]).toBe(`DELETE FROM "notification_rules" WHERE "target_type" = 'label'`);
    expect(queries.slice(2)).toEqual([
      `ALTER TABLE "notification_logs" DROP COLUMN "target_label"`,
      `ALTER TABLE "notification_logs" ALTER COLUMN "agent_name" SET NOT NULL`,
      `DROP INDEX "IDX_notification_rules_label"`,
      `ALTER TABLE "notification_rules" DROP CONSTRAINT "CHK_notification_rules_target"`,
      `ALTER TABLE "notification_rules" ALTER COLUMN "agent_name" SET NOT NULL`,
      `ALTER TABLE "notification_rules" ALTER COLUMN "agent_id" SET NOT NULL`,
      `ALTER TABLE "notification_rules" DROP COLUMN "label_value"`,
      `ALTER TABLE "notification_rules" DROP COLUMN "label_name"`,
      `ALTER TABLE "notification_rules" DROP COLUMN "target_type"`,
    ]);
  });
});
