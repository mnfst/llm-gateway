import { DataSource } from 'typeorm';
import { AgentUsageDailyService } from '../src/analytics/services/agent-usage-daily.service';

const MIGRATION = 'DropPlanCostsFromDailyUsage1804300000000';

describe('DropPlanCostsFromDailyUsage on days already added up (e2e)', () => {
  let ds: DataSource;

  beforeAll(async () => {
    ds = new DataSource({
      type: 'postgres',
      url:
        process.env['DATABASE_URL'] ?? 'postgresql://myuser:mypassword@localhost:5432/mydatabase',
      entities: ['src/entities/!(*.spec).ts'],
      migrations: ['src/database/migrations/!(*.spec).ts'],
      synchronize: false,
      dropSchema: true,
      logging: false,
    });
    await ds.initialize();
    await ds.runMigrations({ transaction: 'each' });
    let last: string;
    do {
      const rows: Array<{ name: string }> = await ds.query(
        `SELECT "name" FROM "migrations" ORDER BY "id" DESC LIMIT 1`,
      );
      last = rows[0].name;
      await ds.undoLastMigration({ transaction: 'each' });
    } while (last !== MIGRATION);

    await ds.query(`INSERT INTO "tenants" ("id", "name", "is_active") VALUES ('t1', 't1', true)`);
    await ds.query(
      `INSERT INTO "agents" ("id", "tenant_id", "name", "is_playground") VALUES ('a1', 't1', 'a1', false)`,
    );
    const attempt = (id: string, day: string, authType: string, cost: number, counted: boolean) =>
      ds.query(
        `INSERT INTO "agent_messages"
           ("id", "tenant_id", "agent_id", "timestamp", "status", "auth_type", "cost_usd", "agent_usage_rolled_up_at")
         VALUES ($1, 't1', 'a1', $2, 'success', $3, $4, ${counted ? 'NOW()' : 'NULL'})`,
        [id, `${day}T12:00:00`, authType, cost],
      );
    await attempt('m1', '2026-01-10', 'api_key', 2, true);
    await attempt('m2', '2026-01-10', 'subscription', 3, true);
    await attempt('m3', '2026-01-11', 'local', 4, true);
    await attempt('m4', '2026-01-11', 'subscription', 9, false);
    await attempt('m5', '2026-01-11', 'api_key', 6, false);
    for (const [day, cost] of [
      ['2026-01-10', 5],
      ['2026-01-11', 4],
      ['2026-01-12', 1],
    ]) {
      await ds.query(
        `INSERT INTO "agent_usage_daily" ("tenant_id", "agent_id", "day", "cost_usd") VALUES ('t1', 'a1', $1, $2)`,
        [day, cost],
      );
    }
  }, 120_000);

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  const daily = async () => {
    const rows: Array<{ cost_usd: string }> = await ds.query(
      `SELECT "cost_usd" FROM "agent_usage_daily" ORDER BY "day"`,
    );
    return rows.map((row) => Number(row.cost_usd));
  };

  it('takes the plan and local costs it had counted out, and nothing else', async () => {
    await ds.runMigrations({ transaction: 'each' });
    expect(await daily()).toEqual([2, 0, 1]);
  });

  it('puts them back when reverted', async () => {
    await ds.undoLastMigration({ transaction: 'each' });
    expect(await daily()).toEqual([5, 4, 1]);
    await ds.runMigrations({ transaction: 'each' });
  });

  it('adds up the attempts not counted yet by the same rule', async () => {
    await new AgentUsageDailyService(ds).processBatch(250);
    expect(await daily()).toEqual([2, 6, 1]);
  });
});
