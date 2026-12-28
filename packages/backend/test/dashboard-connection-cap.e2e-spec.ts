import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY } from './helpers';

/** The scans a dashboard page can start. */
const DASHBOARD_READS = [
  '/overview?range=7d',
  '/overview?range=24h&agent_name=test-agent',
  '/overview/model-usage?range=7d',
  '/overview/agents/usage?range=7d',
  '/overview/providers/usage?range=7d',
  '/overview/autofix-stats?range=7d',
  '/overview/autofix-timeseries?range=7d&by=disposition',
  '/overview/autofix-per-agent?range=7d',
  '/overview/autofix-per-provider?range=7d',
  '/overview/autofix-per-model?range=7d',
  '/overview/attempt-stats?range=7d',
  '/overview/attempt-timeseries?range=7d',
  '/errors/breakdown?range=7d',
  '/tokens?range=7d',
  '/costs?range=7d',
  '/agents',
  '/messages?range=7d',
  '/messages/filter-options?range=7d',
  '/providers/usage',
  '/provider-analytics?range=7d',
  '/provider-analytics/per-agent-timeseries?range=7d',
  '/routing/test-agent/seen-headers',
];

describe('dashboard reads and the connection pool', () => {
  let app: INestApplication;

  const open = (path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('x-api-key', TEST_API_KEY);

  afterEach(() => app.close());

  // A read that asked for a second connection while holding one would hang here.
  it('answers every dashboard read, all at once, with a single connection', async () => {
    app = await createTestApp({ poolMax: 1 });
    await app.listen(0);
    const answers = await Promise.all(DASHBOARD_READS.map((path) => open(path)));
    expect(
      answers.map(({ status }, i) => [DASHBOARD_READS[i], status]).filter(([, s]) => s !== 200),
    ).toEqual([]);
  });

  it('answers agent traffic while every dashboard read is stuck', async () => {
    app = await createTestApp({ poolMax: 10 });
    await app.listen(0);
    const lock = app.get(DataSource).createQueryRunner();
    await lock.startTransaction();
    await lock.query('LOCK TABLE agent_messages IN ACCESS EXCLUSIVE MODE');

    let finished = 0;
    const reads = DASHBOARD_READS.map((path) => open(path).then(() => finished++));
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const pending = DASHBOARD_READS.length - finished;
      expect(pending).toBeGreaterThanOrEqual(10);
      await request(app.getHttpServer())
        .get('/v1/models')
        .set('authorization', `Bearer ${TEST_OTLP_KEY}`)
        .timeout(5000)
        .expect(200);
      expect(DASHBOARD_READS.length - finished).toBeGreaterThanOrEqual(10);
    } finally {
      await lock.rollbackTransaction();
      await lock.release();
    }
    await Promise.all(reads);
  });
});
