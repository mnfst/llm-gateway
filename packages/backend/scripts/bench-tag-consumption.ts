/**
 * S6-M1 benchmark of the limit spend counters (Spec 01, C7).
 *
 * Fills a fresh database with 1,000,000 agent_messages rows for one tenant
 * (30% tagged, 50 project values, 20 keys, spread over the last 120 days),
 * then runs getTagConsumption and getConsumption (one key) 200 times each on
 * random values, metrics and periods, and prints p50 and p95 in milliseconds.
 *
 *   DATABASE_URL=postgresql://myuser:mypassword@127.0.0.1:5433/<fresh db> \
 *     npx ts-node -T scripts/bench-tag-consumption.ts
 *
 * The database must be empty or freshly migrated: the script runs the
 * migrations, then refuses to run when the bench tenant already has rows,
 * unless BENCH_REUSE=1 (then it only measures).
 */
import { performance } from 'node:perf_hooks';
import dataSource from '../src/database/datasource';
import { runMigrationsWithAdvisoryLock } from '../src/database/run-migrations-with-lock';
import { LimitConsumptionQueries } from '../src/notifications/services/limit-consumption-queries';
import { AgentMessage } from '../src/entities/agent-message.entity';
import { Agent } from '../src/entities/agent.entity';
import { computePeriodBoundaries } from '../src/common/utils/period.util';

const TENANT = 'bench-tenant';
const TOTAL_ROWS = Number(process.env['BENCH_ROWS'] ?? 1_000_000);
const BATCH = 200_000;
const RUNS = 200;
const PROJECTS = 50;
const PERIODS = ['hour', 'day', 'week', 'month'] as const;
const METRICS = ['tokens', 'cost'] as const;
const KEYS = 20;

type Bench = (
  period: (typeof PERIODS)[number],
  metric: (typeof METRICS)[number],
) => Promise<unknown>;

/** Runs `bench` RUNS times on random periods and metrics; answers p50, p95 and max in ms. */
async function measure(bench: Bench): Promise<Record<string, number>> {
  const timings: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const period = PERIODS[Math.floor(Math.random() * PERIODS.length)];
    const metric = METRICS[Math.floor(Math.random() * METRICS.length)];
    const start = performance.now();
    await bench(period, metric);
    timings.push(performance.now() - start);
  }
  timings.sort((a, b) => a - b);
  return {
    p50_ms: Number(percentile(timings, 50).toFixed(2)),
    p95_ms: Number(percentile(timings, 95).toFixed(2)),
    max_ms: Number(timings[timings.length - 1].toFixed(2)),
  };
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

/**
 * The tenant and the keys getConsumption resolves by name before it sums their
 * attempts. Run on every bench, so a database filled by an older version of
 * this script (BENCH_REUSE=1) measures the key path too, not the no-key one.
 */
async function ensureKeys(): Promise<void> {
  await dataSource.query(
    `INSERT INTO tenants (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING`,
    [TENANT],
  );
  await dataSource.query(
    `INSERT INTO agents (id, name, tenant_id)
     SELECT 'bench-agent-' || i, 'bench-agent-' || i, $1 FROM generate_series(0, ${KEYS - 1}) AS i
     ON CONFLICT DO NOTHING`,
    [TENANT],
  );
}

async function fill(): Promise<void> {
  // Rows i where i % 10 < 3 carry a project (30%), and (i / 10) % 50 spreads them
  // evenly over the 50 values (i % 50 would reach only 15 of them, since it
  // shares the factor 10 with the 30% filter). One in three tagged rows also
  // carries a team, so the pair filter must match inside larger objects.
  for (let offset = 0; offset < TOTAL_ROWS; offset += BATCH) {
    const size = Math.min(BATCH, TOTAL_ROWS - offset);
    await dataSource.query(
      `INSERT INTO agent_messages (id, tenant_id, agent_id, agent_name, timestamp, status, model,
         input_tokens, output_tokens, cost_usd, tags)
       SELECT gen_random_uuid()::text, $1, 'bench-agent-' || (i % ${KEYS}), 'bench-agent-' || (i % ${KEYS}),
         NOW() - (random() * interval '120 days'), 'ok', 'gpt-4o',
         (random() * 1000)::int, (random() * 500)::int, round((random() * 0.05)::numeric, 6),
         CASE
           WHEN i % 10 < 3 AND i % 3 = 0
             THEN jsonb_build_object('project', 'p' || ((i / 10) % ${PROJECTS}), 'team', 't' || (i % 7))
           WHEN i % 10 < 3 THEN jsonb_build_object('project', 'p' || ((i / 10) % ${PROJECTS}))
           ELSE '{}'::jsonb
         END
       FROM generate_series($2::int, $3::int) AS i`,
      [TENANT, offset, offset + size - 1],
    );
    console.log(`inserted ${offset + size} / ${TOTAL_ROWS}`);
  }
  await dataSource.query('VACUUM ANALYZE agent_messages');
}

async function main(): Promise<void> {
  if (!process.env['DATABASE_URL']) throw new Error('Set DATABASE_URL to a fresh database.');
  // The datasource prefers MIGRATION_DATABASE_URL and DATABASE_UNPOOLED_URL
  // over DATABASE_URL: refuse unless the URL it connects to is DATABASE_URL.
  const usedUrl = (dataSource.options as { url?: string }).url;
  if (usedUrl !== process.env['DATABASE_URL']) {
    throw new Error(
      'Unset MIGRATION_DATABASE_URL and DATABASE_UNPOOLED_URL: the bench would write to them instead of DATABASE_URL.',
    );
  }
  await dataSource.initialize();
  try {
    await runMigrationsWithAdvisoryLock(dataSource);
    await ensureKeys();
    const [{ count }] = await dataSource.query(
      `SELECT count(*)::int AS count FROM agent_messages WHERE tenant_id = $1`,
      [TENANT],
    );
    if (count === 0) {
      await fill();
    } else if (process.env['BENCH_REUSE'] !== '1') {
      throw new Error(
        `${TENANT} already has ${count} rows. Use a fresh database or BENCH_REUSE=1.`,
      );
    }

    const service = new LimitConsumptionQueries(
      dataSource.getRepository(AgentMessage),
      dataSource.getRepository(Agent),
    );

    // Warm-up, not measured: the first queries load the plan and the pages.
    for (let i = 0; i < 20; i++) {
      const { periodStart, periodEnd } = computePeriodBoundaries('month', 'current');
      await service.getTagConsumption(TENANT, 'project', `p${i}`, 'cost', periodStart, periodEnd);
      await service.getConsumption(TENANT, `bench-agent-${i}`, 'cost', periodStart, periodEnd);
    }

    const tag = await measure((period, metric) => {
      const { periodStart, periodEnd } = computePeriodBoundaries(period, 'current');
      const value = `p${Math.floor(Math.random() * PROJECTS)}`;
      return service.getTagConsumption(TENANT, 'project', value, metric, periodStart, periodEnd);
    });
    const key = await measure((period, metric) => {
      const { periodStart, periodEnd } = computePeriodBoundaries(period, 'current');
      const name = `bench-agent-${Math.floor(Math.random() * KEYS)}`;
      return service.getConsumption(TENANT, name, metric, periodStart, periodEnd);
    });

    const [{ tagged }] = await dataSource.query(
      `SELECT count(*)::int AS tagged FROM agent_messages
       WHERE tenant_id = $1 AND tags <> '{}'::jsonb`,
      [TENANT],
    );
    console.log(
      JSON.stringify({
        rows: TOTAL_ROWS,
        tagged_rows: tagged,
        project_values: (
          await dataSource.query(
            `SELECT count(DISTINCT tags->>'project')::int AS n FROM agent_messages
             WHERE tenant_id = $1 AND tags ? 'project'`,
            [TENANT],
          )
        )[0].n,
        runs: RUNS,
        tag_consumption: tag,
        key_consumption: key,
      }),
    );
  } finally {
    await dataSource.destroy();
  }
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
