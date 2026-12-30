/**
 * `POST /v1/decisions`: the Decisions format on the gateway, with an agent
 * key. The model id picks the decision model connection of the account, which
 * is stubbed at `global.fetch`. A call that is admitted writes no request; a
 * call Manifest refuses is recorded like a refusal of the proxy.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTestApp, TEST_OTLP_KEY } from './helpers';
import { ProxyRateLimiter } from '../src/routing/proxy/proxy-rate-limiter';
import { Outside, StubCall, closeApp, json, owner, requestRows, waitFor } from './workflow-helpers';

const DECIDER_URL = 'https://decider.test/v1';
const OTHER_USER = 'decisions-other-user';

let app: INestApplication;
let ds: DataSource;
let decider: StubCall[];
/** The HTTP status the decision model answers with. */
let deciderStatus = 200;
let otherKey: string;
let otherTenantId: string;
const outside = new Outside();

const predicate = { type: 'predicate', name: 'spam', instructions: 'Is this spam?' };
const choice = {
  type: 'choice',
  name: 'language',
  instructions: 'Which language is this?',
  choices: [{ value: 'en' }, { value: 'fr' }],
};

function decisions(body: unknown, key: string | null = TEST_OTLP_KEY): request.Test {
  const call = request(app.getHttpServer()).post('/v1/decisions');
  if (key !== null) call.set('Authorization', `Bearer ${key}`);
  return call.send(body as object);
}

/** A decision model: every predicate is 0.92 yes, every choice is its first option. */
function answer({ body }: StubCall): Response {
  if (deciderStatus !== 200) return json({ error: 'no' }, deciderStatus);
  const questions = body.questions as Array<{ type: string; name: string }>;
  const answers = questions.map(({ type, name }) =>
    type === 'predicate'
      ? { type, name, probability: 0.92 }
      : { type, name, choice: 'en', confidence: 0.81 },
  );
  return json({ model: 'upstream-name', answers, usage: { input_tokens: 12, output_tokens: 2 } });
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
  decider = outside.route(DECIDER_URL, answer);
  outside.install();
  const other = await owner(app, 'post', '/api/v1/agents', OTHER_USER)
    .send({ name: 'their-key' })
    .expect(201);
  otherKey = other.body.apiKey as string;
  [{ tenant_id: otherTenantId }] = await ds.query(`SELECT tenant_id FROM agents WHERE id = $1`, [
    other.body.agent.id,
  ]);
}, 60000);

afterAll(async () => {
  outside.restore();
  await closeApp(app);
});

beforeEach(() => {
  decider.length = 0;
  deciderStatus = 200;
});

describe('POST /v1/decisions', () => {
  it('answers 401 without a key, in the error shape of the API', async () => {
    const res = await decisions({ model: 'my-decider', input: 'x', questions: [predicate] }, null);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: { message: 'Authorization header required', type: 'auth_error' },
    });
  });

  it('answers 401 to a key that does not exist', async () => {
    const res = await decisions(
      { model: 'my-decider', input: 'x', questions: [predicate] },
      'mnfst_not-a-real-key-000',
    );

    expect(res.status).toBe(401);
    expect(res.body.error.type).toBe('auth_error');
  });

  it('answers 404 model_not_found when no connection of the account serves the model', async () => {
    const res = await decisions({ model: 'my-decider', input: 'x', questions: [predicate] });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        message: "Model 'my-decider' not found: no decision model of this account serves it",
        type: 'model_not_found',
        param: 'model',
      },
    });
  });

  it('answers 400 with the field in fault for a body it cannot read', async () => {
    const res = await decisions({ model: 'my-decider', input: 'x', questions: [] });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ type: 'invalid_request_error', param: 'questions' });
  });

  describe('with a decision model connected', () => {
    beforeAll(async () => {
      await owner(app, 'post', '/api/v1/guardrails')
        .send({
          provider: 'compatible_decisions',
          name: 'Decider',
          settings: { baseUrl: DECIDER_URL, model: 'my-decider' },
          api_key: 'dk-test-key',
        })
        .expect(201);
    });

    it('asks the connection that serves the model and answers under the id asked for', async () => {
      const body = { model: 'my-decider', input: 'Buy now!!!', questions: [predicate, choice] };

      const res = await decisions(body).expect(200);

      expect(res.body).toEqual({
        model: 'my-decider',
        answers: [
          { type: 'predicate', name: 'spam', probability: 0.92 },
          { type: 'choice', name: 'language', choice: 'en', confidence: 0.81 },
        ],
        usage: { input_tokens: 12, output_tokens: 2, total_tokens: 14 },
      });
      expect(decider).toHaveLength(1);
      expect(decider[0].url).toBe(`${DECIDER_URL}/decisions`);
      expect(decider[0].headers.authorization).toBe('Bearer dk-test-key');
      expect(decider[0].body).toEqual(body);
    });

    it('writes nothing to the Requests log for a call that was admitted', async () => {
      await decisions({ model: 'my-decider', input: 'x', questions: [predicate] }).expect(200);
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(await requestRows(ds)).toEqual([]);
    });

    it('gives the only compatible endpoint a model id nothing else serves', async () => {
      const res = await decisions({ model: 'another-model', input: 'x', questions: [predicate] });

      expect(res.status).toBe(200);
      expect(res.body.model).toBe('another-model');
      expect(decider[0].body.model).toBe('another-model');
    });

    it('answers 502 upstream_error when the decision model fails, never its own words', async () => {
      deciderStatus = 500;

      const res = await decisions({ model: 'my-decider', input: 'x', questions: [predicate] });

      expect(res.status).toBe(502);
      expect(res.body).toEqual({
        error: {
          message: 'The decision model answered an error (HTTP 500)',
          type: 'upstream_error',
        },
      });
      // One second try for a service that is briefly away.
      expect(decider).toHaveLength(2);
    });

    it('answers 404 when the decision model does not know the model', async () => {
      deciderStatus = 404;

      const res = await decisions({ model: 'my-decider', input: 'x', questions: [predicate] });

      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ type: 'model_not_found', param: 'model' });
      expect(decider).toHaveLength(1);
    });

    it('never asks the connection of another account', async () => {
      const res = await decisions(
        { model: 'my-decider', input: 'x', questions: [predicate] },
        otherKey,
      );

      expect(res.status).toBe(404);
      expect(res.body.error.type).toBe('model_not_found');
      expect(decider).toHaveLength(0);
    });
  });

  it('refuses a call over the rate limit of the account with 429, and records the refusal', async () => {
    // The account used up its minute, as its requests to /v1 would.
    const limiter = app.get(ProxyRateLimiter);
    const admitted = (): boolean => {
      try {
        limiter.checkLimit(otherTenantId);
        return true;
      } catch {
        return false;
      }
    };
    for (let count = 0; count < 100_000 && admitted(); count++);

    const res = await decisions(
      { model: 'my-decider', input: 'x', questions: [predicate] },
      otherKey,
    );

    expect(res.status).toBe(429);
    expect(res.body.error.type).toBe('rate_limit_error');
    expect(res.body.error.message).toContain('M201');
    expect(decider).toHaveLength(0);
    const rows = await waitFor(
      () => requestRows(ds, otherTenantId),
      (found) => found.length >= 1,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ error_code: 'M201', error_message: res.body.error.message });
    // The other account is not slowed down by it.
    await decisions({ model: 'my-decider', input: 'x', questions: [predicate] }).expect(200);
  });
});
