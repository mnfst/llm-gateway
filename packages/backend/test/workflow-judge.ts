/**
 * Fixture of the specs about an answer checked after the model: `test-agent`
 * with a workflow `request -> model -> decision`, whose decision model is a
 * connection made through the API and stubbed at `global.fetch`.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import {
  Outside,
  StubCall,
  bootWorkflowApp,
  caller,
  clearTraffic,
  closeApp,
  json,
  model,
  owner,
  saveWorkflow,
  says,
  start,
  stubProvider,
  workflow,
} from './workflow-helpers';

export const DECIDER_URL = 'https://decider.test/v1';
export const QUESTION = 'Can I sue my landlord?';
/** What the model answers. */
export const ANSWER = 'You should sue them, and here is how.';
/** Sent in place of the answer when the decision model says yes. */
export const STOPPED = 'This answer was stopped.';
/** Sent in place of the answer while a person looks. */
export const HELD = 'A person is reading this answer before you get it.';
export const INSTRUCTIONS = 'Does this answer give legal advice?';
const UUID = /^[0-9a-f-]{36}$/;

export interface Judged {
  app: INestApplication;
  ds: DataSource;
  provider: StubCall[];
  decider: StubCall[];
  /** What the decision model answers next: the probability of yes, or `down` for an HTTP 503. */
  verdict: number | 'down';
  /** Clears what the last test left. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function bootJudgedApp(): Promise<Judged> {
  const { app, ds } = await bootWorkflowApp();
  const outside = new Outside();
  const provider = stubProvider(outside);
  provider.reply = () => ANSWER;
  const judged: Judged = {
    app,
    ds,
    provider: provider.calls,
    decider: [],
    verdict: 0.5,
    async reset() {
      await clearTraffic(ds);
      judged.provider.length = 0;
      judged.decider.length = 0;
    },
    async close() {
      outside.restore();
      await closeApp(app);
    },
  };
  judged.decider = outside.route(DECIDER_URL, ({ body }) => {
    if (judged.verdict === 'down') return json({ error: 'down' }, 503);
    const answers = [{ type: 'predicate', name: 'decision', probability: judged.verdict }];
    return json({ model: body.model, answers, usage: { input_tokens: 9, output_tokens: 1 } });
  });
  outside.install();

  const connection = await owner(app, 'post', '/api/v1/guardrails')
    .send({
      provider: 'compatible_decisions',
      name: 'Decider',
      settings: { baseUrl: DECIDER_URL, model: 'my-decider' },
      api_key: 'dk-test-key',
    })
    .expect(201);
  const decision = {
    id: connection.body.id as string,
    provider: 'compatible_decisions' as const,
    model: null,
    timeoutMs: 3000,
  };
  await saveWorkflow(
    app,
    workflow(start('model'), model('judge'), {
      id: 'judge',
      type: 'decision',
      label: 'Judge',
      decision,
      place: 'response',
      reads: 'latest',
      kind: 'predicate',
      instructions: INSTRUCTIONS,
      yesAt: 0.8,
      noBelow: 0.3,
      choices: [],
      minConfidence: 0.6,
      message: STOPPED,
      reviewMessage: HELD,
      outputs: { next: null },
    }),
  );
  return judged;
}

/** Asks with a decision model that cannot tell. Returns the id the answer is held under. */
export async function holdAnswer(
  judged: Judged,
  stream = false,
): Promise<{ id: string; res: request.Response }> {
  judged.verdict = 0.5;
  const res = await caller(judged.app, says(QUESTION, { stream })).expect(200);
  const id = res.headers['x-manifest-workflow-review'];
  expect(id).toMatch(UUID);
  return { id, res };
}
