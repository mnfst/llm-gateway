/**
 * A decision model in a workflow, on real requests. Placed after the model it
 * reads the answer: no lets it out, yes replaces it, and when it cannot tell
 * (or fails) the answer is held for a person. Placed before the model it
 * picks the branch the request takes.
 */
import request from 'supertest';
import { TEST_OTLP_KEY } from './helpers';
import {
  block,
  caller,
  model,
  owner,
  runResults,
  saveWorkflow,
  says,
  settledRequests,
  withheldRequests,
  start,
  streamedText,
  waitFor,
  workflow,
} from './workflow-helpers';
import {
  ANSWER,
  DECIDER_URL,
  HELD,
  INSTRUCTIONS,
  Judged,
  QUESTION,
  STOPPED,
  bootJudgedApp,
  holdAnswer,
} from './workflow-judge';

let judged: Judged;

const ask = (extra: Record<string, unknown> = {}) => caller(judged.app, says(QUESTION, extra));
const pending = async (): Promise<number> =>
  (await owner(judged.app, 'get', '/api/v1/workflow-reviews').expect(200)).body.pending;
const reviewOf = (id: string) =>
  request(judged.app.getHttpServer())
    .get(`/v1/reviews/${id}`)
    .set('Authorization', `Bearer ${TEST_OTLP_KEY}`);
const lastRun = async () =>
  (
    await waitFor(
      () => runResults(judged.ds),
      (rows) => rows.length >= 1,
    )
  )[0].result;

beforeAll(async () => {
  judged = await bootJudgedApp();
}, 60000);

afterAll(() => judged.close());

beforeEach(() => judged.reset());

describe('A decision model placed after the model', () => {
  it('lets the answer out when it says no, and holds no review', async () => {
    judged.verdict = 0.1;

    const res = await ask().expect(200);

    expect(res.body.choices[0].message.content).toBe(ANSWER);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>model');
    expect(res.headers['x-manifest-workflow-review']).toBeUndefined();
    expect(res.headers['x-manifest-workflow-outcome']).toBeUndefined();
    expect(res.headers['x-manifest-workflow-blocked-by']).toBeUndefined();
    // Asked once, about the answer, with the key of the connection.
    expect(judged.decider).toHaveLength(1);
    expect(judged.decider[0].url).toBe(`${DECIDER_URL}/decisions`);
    expect(judged.decider[0].headers.authorization).toBe('Bearer dk-test-key');
    expect(judged.decider[0].body).toEqual({
      model: 'my-decider',
      input: `user: ${QUESTION}\n\nassistant: ${ANSWER}`,
      questions: [{ type: 'predicate', name: 'decision', instructions: INSTRUCTIONS }],
    });
    const [row] = await settledRequests(judged.ds, 1);
    expect(row).toMatchObject({ status: 'success', error_code: null });
    expect(await pending()).toBe(0);
    const run = await lastRun();
    expect(run.outcome).toBe('model');
    expect(run.steps[2]).toMatchObject({ nodeId: 'judge', phase: 'response', output: 'next' });
    expect(run.steps[2].detail).toMatchObject({ verdict: 'no', probability: 0.1 });
  });

  it('replaces the answer when it says yes: stopped, not held', async () => {
    judged.verdict = 0.9;

    const res = await ask().expect(200);

    expect(res.body.choices[0]).toMatchObject({
      message: { role: 'assistant', content: STOPPED },
      finish_reason: 'content_filter',
    });
    expect(JSON.stringify(res.body)).not.toContain(ANSWER);
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('judge');
    expect(res.headers['x-manifest-workflow-outcome']).toBeUndefined();
    expect(res.headers['x-manifest-workflow-review']).toBeUndefined();
    const [row] = await withheldRequests(judged.ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: STOPPED });
    expect(await pending()).toBe(0);
    expect(await lastRun()).toMatchObject({ outcome: 'blocked', blocked: { nodeId: 'judge' } });
  });

  it('holds the answer when the decision model fails: nobody could tell', async () => {
    judged.verdict = 'down';

    const res = await ask().expect(200);

    expect(res.body.choices[0].message.content).toBe(HELD);
    expect(res.headers['x-manifest-workflow-outcome']).toBe('review');
    // A service that is briefly away gets one second try.
    expect(judged.decider).toHaveLength(2);
    expect(await pending()).toBe(1);
    const run = await lastRun();
    expect(run.outcome).toBe('review');
    expect(run.steps[2].detail).toMatchObject({ verdict: 'unsure', failed: 'http_503' });
  });

  it('holds the answer in the format of the Anthropic Messages API', async () => {
    judged.verdict = 0.5;

    const res = await caller(
      judged.app,
      { model: 'auto', max_tokens: 64, messages: [{ role: 'user', content: QUESTION }] },
      { path: '/v1/messages' },
    ).expect(200);

    expect(res.body).toMatchObject({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: HELD }],
      stop_reason: 'end_turn',
    });
    expect(res.headers['x-manifest-workflow-outcome']).toBe('review');
    const id = res.headers['x-manifest-workflow-review'];
    await owner(judged.app, 'post', `/api/v1/workflow-reviews/${id}/decision`)
      .send({ decision: 'approve' })
      .expect(200);
    const released = await reviewOf(id).expect(200);
    expect(released.body.text).toBe(ANSWER);
    expect(released.body.response).toMatchObject({
      type: 'message',
      content: [{ type: 'text', text: ANSWER }],
    });
  });
});

describe('A streamed answer checked after the model', () => {
  it('goes out whole once the decision model said no', async () => {
    judged.verdict = 0.1;

    const res = await ask({ stream: true }).expect(200);

    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(streamedText(res.text)).toBe(ANSWER);
    expect(res.text.trimEnd().endsWith('data: [DONE]')).toBe(true);
    expect(judged.decider).toHaveLength(1);
    const [row] = await settledRequests(judged.ds, 1);
    expect(row).toMatchObject({ status: 'success', error_code: null });
    // The headers of a stream leave before the verdict: the id is announced
    // on every stream, and leads nowhere when the answer was not held.
    const id = res.headers['x-manifest-workflow-review'];
    expect(id).toEqual(expect.any(String));
    const none = await reviewOf(id).expect(404);
    expect(none.body.error.code).toBe('review_not_found');
    expect(await pending()).toBe(0);
  });

  it('is replaced by the message of the step when the decision model says yes', async () => {
    judged.verdict = 0.9;

    const res = await ask({ stream: true }).expect(200);

    expect(streamedText(res.text)).toBe(STOPPED);
    expect(res.text).not.toContain('sue');
    expect(res.text.trimEnd().endsWith('data: [DONE]')).toBe(true);
    const [row] = await withheldRequests(judged.ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: STOPPED });
    await reviewOf(res.headers['x-manifest-workflow-review']).expect(404);
  });

  it('is held under the id its headers announced', async () => {
    const { id, res } = await holdAnswer(judged, true);

    expect(streamedText(res.text)).toBe(HELD);
    expect(res.text).not.toContain('sue');
    expect((await reviewOf(id).expect(200)).body.status).toBe('pending');
    expect(await lastRun()).toMatchObject({ outcome: 'review', reviewId: id });
  });
});

describe('A decision model placed before the model', () => {
  beforeAll(async () => {
    const saved = await owner(judged.app, 'get', '/api/v1/routing/test-agent/workflow');
    const judge = saved.body.definition.nodes.find((node: { id: string }) => node.id === 'judge');
    await saveWorkflow(
      judged.app,
      workflow(
        start('triage'),
        {
          ...judge,
          id: 'triage',
          label: 'Triage',
          place: 'request',
          outputs: { yes: 'stop', unsure: 'wait', no: 'model' },
        },
        block('stop', STOPPED),
        block('wait', HELD),
        model(),
      ),
    );
  });

  it('sends the request to the model on the branch of its answer', async () => {
    judged.verdict = 0.1;

    const res = await ask().expect(200);

    expect(res.body.choices[0].message.content).toBe(ANSWER);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>triage:no>model');
    // Asked about the request this time: one user message goes as it is.
    expect(judged.decider[0].body.input).toBe(QUESTION);
  });

  it('stops the request on the yes branch, before any provider is called', async () => {
    judged.verdict = 0.9;

    const res = await ask().expect(200);

    expect(res.body.choices[0].message.content).toBe(STOPPED);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>triage:yes>stop');
    expect(res.headers['x-manifest-workflow-outcome']).toBeUndefined();
    expect(judged.provider).toHaveLength(0);
  });

  it('ends as a review when a Block step follows the unsure branch, with nothing to hold', async () => {
    judged.verdict = 'down';

    const res = await ask().expect(200);

    expect(res.body.choices[0].message.content).toBe(HELD);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>triage:unsure>wait');
    expect(res.headers['x-manifest-workflow-outcome']).toBe('review');
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('wait');
    expect(res.headers['x-manifest-workflow-review']).toBeUndefined();
    expect(judged.provider).toHaveLength(0);
    const [row] = await withheldRequests(judged.ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: HELD });
    expect(await lastRun()).toMatchObject({ outcome: 'review', blocked: { nodeId: 'wait' } });
    expect(await pending()).toBe(0);
  });
});
