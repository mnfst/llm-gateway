import { MigrationInterface, QueryRunner } from 'typeorm';
import { sqlDateBucket } from '../../common/utils/postgres-sql';

/**
 * The daily usage of a key counted the cost some subscription attempts carry
 * (GitHub Copilot prices the use of its own plan) as dollars spent. Totals in
 * dollars leave subscriptions and local models out now, so the days already
 * added up are corrected once. Only attempts the rollup has counted matter:
 * the ones it has not read yet follow the new rule.
 */
export class DropPlanCostsFromDailyUsage1804300000000 implements MigrationInterface {
  name = 'DropPlanCostsFromDailyUsage1804300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.apply(queryRunner, 'GREATEST(u."cost_usd" - plan."cost", 0)');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.apply(queryRunner, 'u."cost_usd" + plan."cost"');
  }

  private async apply(queryRunner: QueryRunner, cost: string): Promise<void> {
    await queryRunner.query(`
      UPDATE "agent_usage_daily" u
      SET "cost_usd" = ${cost}, "updated_at" = NOW()
      FROM (
        SELECT "tenant_id", "agent_id", ${sqlDateBucket('"timestamp"')} AS "day",
               SUM("cost_usd") AS "cost"
        FROM "agent_messages"
        WHERE "auth_type" IN ('subscription', 'local')
          AND "cost_usd" > 0
          AND "agent_usage_rolled_up_at" IS NOT NULL
        GROUP BY 1, 2, 3
      ) plan
      WHERE u."tenant_id" = plan."tenant_id"
        AND u."agent_id" = plan."agent_id"
        AND u."day"::text = plan."day"::text
    `);
  }
}
