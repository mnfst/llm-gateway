/**
 * An answer held for a person: the decision model placed after the model
 * cannot tell, the caller gets the step's message and the id of a review,
 * someone of the account releases the answer or keeps it back, and the caller
 * reads what became of it.
 */
import { DataSource } from 'typeorm';
import request from 'supertest';
import { TEST_OTLP_KEY } from './helpers';
import {
  AGENT_NAME,
  attemptRows,
  owner,
  runResults,
  withheldRequests,
  streamedText,
  waitFor,
} from './workflow-helpers';
import { ANSWER, HELD, Judged, bootJudgedApp, holdAnswer } from './workflow-judge';

const OTHER_USER = 'reviews-other-user';

let judged: Judged;
let ds: DataSource;
let otherKey: string;

const reviews = (path = '', userId?: string) =>
  owner(judged.app, 'get', `/api/v1/workflow-reviews${path}`, userId);
const decide = (id: string, decision: string, userId?: string) =>
  owner(judged.app, 'post', `/api/v1/workflow-reviews/${id}/decision`, userId).send({ decision });
const asCaller = (id: string, key = TEST_OTLP_KEY) =>
  request(judged.app.getHttpServer())
    .get(`/v1/reviews/${id}`)
    .set('Authorization', `Bearer ${key}`);
const storedReview = async (id: string) =>
  (await ds.query(`SELECT * FROM workflow_reviews WHERE id = $1`, [id]))[0];
const held = (stream = false) => holdAnswer(judged, stream);

beforeAll(async () => {
  judged = await bootJudgedApp();
  ds = judged.ds;
  const second = await owner(judged.app, 'post', '/api/v1/agents').send({ name: 'second-key' });
  otherKey = second.body.apiKey as string;
  await owner(judged.app, 'post', '/api/v1/agents', OTHER_USER)
    .send({ name: 'their-key' })
    .expect(201);
}, 60000);

afterAll(() => judged.close());

beforeEach(() => judged.reset());

describe('An answer held for a person', () => {
  it('gives the caller the message of the step, and keeps the answer encrypted', async () => {
    const { id, res } = await held();

    expect(res.body.choices[0].message).toEqual({ role: 'assistant', content: HELD });
    expect(JSON.stringify(res.body)).not.toContain(ANSWER);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>model');
    expect(res.headers['x-manifest-workflow-outcome']).toBe('review');
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('judge');
    expect(judged.provider).toHaveLength(1);

    // The request failed for the caller; the provider did its work.
    const [row] = await withheldRequests(ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: HELD });
    expect(await attemptRows(ds, 1)).toEqual([
      { status: 'success', provider: 'openai', error_code: null },
    ]);
    const [run] = await waitFor(
      () => runResults(ds),
      (rows) => rows.length >= 1,
    );
    expect(run.result).toMatchObject({
      outcome: 'review',
      blocked: { nodeId: 'judge', message: HELD },
      reviewId: id,
    });
    expect(JSON.stringify(run.result)).not.toContain(ANSWER);

    const stored = await storedReview(id);
    expect(stored).toMatchObject({ status: 'pending', node_id: 'judge', request_id: row.id });
    expect(stored.answer_encrypted).toEqual(expect.any(String));
    expect(stored.answer_encrypted).not.toContain('sue');

    const list = await reviews().expect(200);
    expect(list.body.pending).toBe(1);
    expect(list.body.reviews).toEqual([
      expect.objectContaining({
        id,
        agent_name: AGENT_NAME,
        request_id: row.id,
        node_id: 'judge',
        status: 'pending',
        chars: ANSWER.length,
        decided_at: null,
      }),
    ]);
    // The list never carries the answer; opening the review does.
    expect(JSON.stringify(list.body)).not.toContain(ANSWER);
    expect((await reviews(`/${id}`).expect(200)).body.text).toBe(ANSWER);
  });

  it('tells the caller it is pending without the answer, then gives it once approved', async () => {
    const { id } = await held();

    const waiting = await asCaller(id).expect(200);
    expect(waiting.body).toEqual({
      id,
      object: 'workflow.review',
      status: 'pending',
      created_at: expect.any(String),
      decided_at: null,
    });

    const approved = await decide(id, 'approve').expect(200);
    expect(approved.body).toMatchObject({ id, status: 'approved', text: ANSWER });

    const released = await asCaller(id).expect(200);
    expect(released.body).toMatchObject({ status: 'approved', text: ANSWER });
    expect(released.body.decided_at).toEqual(expect.any(String));
    expect(released.body.response.choices[0].message).toMatchObject({
      role: 'assistant',
      content: ANSWER,
    });
    expect(released.body.events).toBeUndefined();

    // Decided once: neither answer changes it.
    const again = await decide(id, 'reject').expect(409);
    expect(again.body.message).toBe('This answer is no longer waiting: approved');
    await decide(id, 'approve').expect(409);
    expect((await asCaller(id).expect(200)).body.text).toBe(ANSWER);
    expect((await storedReview(id)).decided_by_user_id).toBe('test-user-001');
  });

  it('deletes the answer when it is rejected', async () => {
    const { id } = await held();

    const rejected = await decide(id, 'reject').expect(200);

    expect(rejected.body).toMatchObject({ id, status: 'rejected', text: null });
    expect(await storedReview(id)).toMatchObject({ status: 'rejected', answer_encrypted: null });
    const told = await asCaller(id).expect(200);
    expect(told.body.status).toBe('rejected');
    expect(told.body.text).toBeUndefined();
    expect(told.body.response).toBeUndefined();
    await decide(id, 'approve').expect(409);
    expect((await reviews('?status=pending').expect(200)).body).toEqual({
      reviews: [],
      pending: 0,
    });
  });

  it('holds a streamed answer too, and gives its events once approved', async () => {
    const { id, res } = await held(true);

    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(streamedText(res.text)).toBe(HELD);
    expect(res.text).not.toContain('sue');
    // The headers of a stream leave before the verdict: only the id is there,
    // and `GET /v1/reviews/:id` says whether the answer was held.
    expect(res.headers['x-manifest-workflow-outcome']).toBeUndefined();
    expect(res.headers['x-manifest-workflow-blocked-by']).toBeUndefined();
    const [row] = await withheldRequests(ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: HELD });

    expect((await asCaller(id).expect(200)).body.events).toBeUndefined();
    await decide(id, 'approve').expect(200);

    const released = await asCaller(id).expect(200);
    expect(released.body).toMatchObject({ status: 'approved', text: ANSWER });
    expect(streamedText(released.body.events)).toBe(ANSWER);
    expect(released.body.response).toBeUndefined();
  });

  it('refuses a decision that is neither approve nor reject', async () => {
    const { id } = await held();

    const res = await decide(id, 'maybe').expect(400);

    expect(res.body.message).toBe('decision must be one of: approve, reject');
    expect((await storedReview(id)).status).toBe('pending');
  });

  it('is out of reach of another account, and of another key of the same account', async () => {
    const { id } = await held();

    expect((await reviews('', OTHER_USER).expect(200)).body).toEqual({ reviews: [], pending: 0 });
    await reviews(`/${id}`, OTHER_USER).expect(404);
    await decide(id, 'approve', OTHER_USER).expect(404);
    await decide(id, 'reject', OTHER_USER).expect(404);
    expect(await storedReview(id)).toMatchObject({ status: 'pending' });
    expect((await storedReview(id)).answer_encrypted).toEqual(expect.any(String));

    const other = await asCaller(id, otherKey).expect(404);
    expect(other.body.error).toMatchObject({ code: 'review_not_found' });
    await request(judged.app.getHttpServer()).get(`/v1/reviews/${id}`).expect(401);
    // Released, it still belongs to the key that asked.
    await decide(id, 'approve').expect(200);
    await asCaller(id, otherKey).expect(404);
  });
});
