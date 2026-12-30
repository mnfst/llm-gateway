/**
 * @jest-environment ./test/paris-timezone.environment.js
 *
 * The dates of a workflow, its runs, the answers held for a person and the
 * connections name the real instant, whatever the timezone of the server.
 * They are stored as UTC wall-clock: a JS date written through TypeORM would
 * be stored in the timezone of the process and read back an offset away.
 */
import request from 'supertest';
import { TEST_OTLP_KEY } from './helpers';
import { AGENT_NAME, owner, waitFor } from './workflow-helpers';
import { Judged, bootJudgedApp, holdAnswer } from './workflow-judge';

let judged: Judged;

/** Far under the one or two hours Paris is ahead of UTC. */
const CLOSE_MS = 5 * 60_000;
const isNow = (iso: unknown): void => {
  expect(typeof iso).toBe('string');
  expect(Math.abs(Date.parse(iso as string) - Date.now())).toBeLessThan(CLOSE_MS);
};

beforeAll(async () => {
  judged = await bootJudgedApp();
}, 60000);

afterAll(() => judged.close());

describe('Dates of the workflow tables on a server that is not in UTC', () => {
  it('runs in a timezone ahead of UTC', () => {
    expect(new Date().getTimezoneOffset()).toBeLessThan(0);
  });

  it('dates a connection when it is made and when it is changed', async () => {
    const made = await owner(judged.app, 'post', '/api/v1/guardrails')
      .send({ provider: 'presidio', name: 'Dated', settings: { baseUrl: 'https://pii.test' } })
      .expect(201);
    isNow(made.body.created_at);
    isNow(made.body.updated_at);

    const changed = await owner(judged.app, 'patch', `/api/v1/guardrails/${made.body.id}`)
      .send({ name: 'Dated again' })
      .expect(200);
    isNow(changed.body.created_at);
    isNow(changed.body.updated_at);

    const list = await owner(judged.app, 'get', '/api/v1/guardrails').expect(200);
    const listed = list.body.find((entry: { id: string }) => entry.id === made.body.id);
    expect(listed.updated_at).toBe(changed.body.updated_at);
    expect(listed.created_at).toBe(made.body.created_at);
  });

  it('dates a run, a held answer and its decision', async () => {
    const { id } = await holdAnswer(judged);

    // The run is written after the answer went out.
    const runs = await waitFor(
      async () =>
        (await owner(judged.app, 'get', `/api/v1/routing/${AGENT_NAME}/workflow/runs`).expect(200))
          .body as Array<{ created_at: string }>,
      (list) => list.length > 0,
    );
    isNow(runs[0]?.created_at);

    const waiting = await owner(judged.app, 'get', `/api/v1/workflow-reviews/${id}`).expect(200);
    isNow(waiting.body.created_at);
    expect(waiting.body.decided_at).toBeNull();

    const decided = await owner(judged.app, 'post', `/api/v1/workflow-reviews/${id}/decision`)
      .send({ decision: 'approve' })
      .expect(200);
    isNow(decided.body.decided_at);

    const forCaller = await request(judged.app.getHttpServer())
      .get(`/v1/reviews/${id}`)
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .expect(200);
    isNow(forCaller.body.created_at);
    isNow(forCaller.body.decided_at);
  });

  it('dates the workflow of a key, and of its copy', async () => {
    const source = await owner(judged.app, 'get', `/api/v1/routing/${AGENT_NAME}/workflow`);
    isNow(source.body.updated_at);

    const copy = await owner(judged.app, 'post', `/api/v1/agents/${AGENT_NAME}/duplicate`)
      .send({ name: 'dated-copy' })
      .expect(201);
    const copied = await owner(
      judged.app,
      'get',
      `/api/v1/routing/${copy.body.agent.name}/workflow`,
    ).expect(200);
    isNow(copied.body.updated_at);
  });
});
