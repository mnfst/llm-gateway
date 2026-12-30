/**
 * A Guardrail step that masks, on real requests: a Presidio connection made
 * through the API, its service stubbed at `global.fetch`. The provider must
 * never see the value, the caller must get it back, and a guardrail that
 * cannot answer stops the request or lets it through as the step says.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { WorkflowDefinition } from 'manifest-shared';
import {
  Outside,
  StubCall,
  attemptRows,
  bootWorkflowApp,
  caller,
  clearTraffic,
  closeApp,
  forgetRouting,
  json,
  model,
  owner,
  runResults,
  saveWorkflow,
  says,
  settledRequests,
  start,
  streamedText,
  stubProvider,
  waitFor,
  workflow,
} from './workflow-helpers';

const PRESIDIO_URL = 'http://presidio.test:5002';
const BROKEN_URL = 'http://presidio-broken.test:5002';
const EMAIL = 'jane.doe@acme.io';
const ASKED = `Write to ${EMAIL} about the invoice.`;
const UNREACHABLE =
  'This request could not be checked by a guardrail, so it was stopped. Try again in a moment.';

let app: INestApplication;
let ds: DataSource;
let provider: ReturnType<typeof stubProvider>;
let presidio: StubCall[];
let broken: StubCall[];
let brokenStatus = 500;
let presidioId: string;
let brokenId: string;
const outside = new Outside();

/** Presidio's `/analyze`: the emails of the text, by their place in it. */
function analyze({ body }: StubCall): Response {
  const text = String(body.text);
  const found = [...text.matchAll(/[\w.]+@[\w.]+\.\w+/g)].map((match) => ({
    entity_type: 'EMAIL_ADDRESS',
    start: match.index,
    end: match.index + match[0].length,
    score: 0.99,
  }));
  return json(found);
}

async function connect(name: string, baseUrl: string): Promise<string> {
  const res = await owner(app, 'post', '/api/v1/guardrails')
    .send({ provider: 'presidio', name, settings: { baseUrl } })
    .expect(201);
  return res.body.id as string;
}

/** Request, mask with the guardrail, model, put the values back. */
const masking = (connectionId: string, onError: 'block' | 'continue'): WorkflowDefinition =>
  workflow(
    start('mask'),
    {
      id: 'mask',
      type: 'guard',
      label: 'Mask',
      guardrail: { id: connectionId, provider: 'presidio', timeoutMs: 3000, onError },
      action: 'mask',
      reads: 'conversation',
      message: '',
      outputs: { next: 'model' },
    },
    model('restore'),
    { id: 'restore', type: 'restore', label: 'Restore', outputs: { next: null } },
  );

const lastRun = async () =>
  (
    await waitFor(
      () => runResults(ds),
      (rows) => rows.length >= 1,
    )
  )[0].result;

beforeAll(async () => {
  ({ app, ds } = await bootWorkflowApp());
  provider = stubProvider(outside);
  provider.reply = (userText) => `Done: ${userText}`;
  presidio = outside.route(PRESIDIO_URL, analyze);
  broken = outside.route(BROKEN_URL, () => json({ error: 'no' }, brokenStatus));
  outside.install();
  presidioId = await connect('Presidio', PRESIDIO_URL);
  brokenId = await connect('Presidio that fails', BROKEN_URL);
}, 60000);

afterAll(async () => {
  outside.restore();
  await closeApp(app);
});

beforeEach(async () => {
  await clearTraffic(ds);
  for (const calls of [provider.calls, presidio, broken]) calls.length = 0;
});

describe('A guardrail that masks', () => {
  beforeAll(async () => {
    await saveWorkflow(app, masking(presidioId, 'block'));
  });

  it('lists the connection without a key, used by the workflow of the key', async () => {
    const res = await owner(app, 'get', '/api/v1/guardrails').expect(200);

    expect(res.body.find((entry: { id: string }) => entry.id === presidioId)).toMatchObject({
      provider: 'presidio',
      settings: { baseUrl: PRESIDIO_URL },
      has_api_key: false,
      used_by: ['Test Agent'],
    });
    // A connection a workflow uses cannot be deleted from under it.
    await owner(app, 'delete', `/api/v1/guardrails/${presidioId}`).expect(409);
  });

  it('sends the placeholder to the provider and gives the value back in a JSON answer', async () => {
    const res = await caller(app, says(ASKED)).expect(200);

    expect(presidio).toHaveLength(1);
    expect(presidio[0].url).toBe(`${PRESIDIO_URL}/analyze`);
    expect(presidio[0].body).toEqual({ text: ASKED, language: 'en', score_threshold: 0.5 });
    expect(provider.calls).toHaveLength(1);
    const sent = provider.calls[0].body.messages as Array<{ role: string; content: string }>;
    expect(JSON.stringify(provider.calls[0].body)).not.toContain(EMAIL);
    expect(sent[sent.length - 1]).toEqual({
      role: 'user',
      content: 'Write to [EMAIL_1] about the invoice.',
    });
    // The model is told what the placeholders are.
    expect(sent[0].role).toBe('system');
    expect(sent[0].content).toContain('Privacy note');

    expect(res.body.choices[0].message.content).toBe(`Done: ${ASKED}`);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>mask>model');
    expect(res.headers['x-manifest-workflow-masked']).toBe('1');

    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'success', error_code: null });
    const run = await lastRun();
    expect(run).toMatchObject({ outcome: 'model', masked: 1, restored: 1 });
    expect(run.steps.map((step) => `${step.nodeId}:${step.phase}`)).toEqual([
      'start:request',
      'mask:request',
      'model:request',
      'restore:response',
    ]);
    expect(run.steps[1].detail).toMatchObject({
      guardrail: 'presidio',
      found: 1,
      types: 'EMAIL 1',
    });
    // The run keeps counts, never the value.
    expect(JSON.stringify(run)).not.toContain(EMAIL);
  });

  it('gives the value back in a streamed answer, whose placeholder comes in pieces', async () => {
    const res = await caller(app, says(ASKED, { stream: true })).expect(200);

    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0].body.stream).toBe(true);
    expect(JSON.stringify(provider.calls[0].body)).not.toContain(EMAIL);
    expect(streamedText(res.text)).toBe(`Done: ${ASKED}`);
    expect(res.text).not.toContain('[EMAIL_1]');
    expect(res.headers['x-manifest-workflow-masked']).toBe('1');
    expect(await lastRun()).toMatchObject({ outcome: 'model', masked: 1, restored: 1 });
  });

  it('gives one placeholder per value, and the same one to a value written twice', async () => {
    const asked = `Copy ${EMAIL} and bob@acme.io, then ${EMAIL} again.`;

    const res = await caller(app, says(asked)).expect(200);

    const sent = provider.calls[0].body.messages as Array<{ content: string }>;
    expect(sent[sent.length - 1].content).toBe(
      'Copy [EMAIL_1] and [EMAIL_2], then [EMAIL_1] again.',
    );
    expect(res.body.choices[0].message.content).toBe(`Done: ${asked}`);
    expect(res.headers['x-manifest-workflow-masked']).toBe('3');
    expect(await lastRun()).toMatchObject({ masked: 3, restored: 3 });
  });

  it('leaves a request with nothing to mask as it is', async () => {
    const res = await caller(app, says('What is the capital of France?')).expect(200);

    expect(provider.calls[0].body.messages).toEqual([
      { role: 'user', content: 'What is the capital of France?' },
    ]);
    expect(res.body.choices[0].message.content).toBe('Done: What is the capital of France?');
    expect(res.headers['x-manifest-workflow-masked']).toBeUndefined();
    expect(await lastRun()).toMatchObject({ outcome: 'model', masked: 0, restored: 0 });
  });
});

describe('A guardrail that cannot answer', () => {
  async function expectStopped(reason: string): Promise<void> {
    const res = await caller(app, says(ASKED)).expect(200);

    expect(res.body.choices[0].message.content).toBe(UNREACHABLE);
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('mask');
    expect(provider.calls).toHaveLength(0);
    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: UNREACHABLE });
    expect(await attemptRows(ds, 1)).toEqual([
      { status: 'failed', provider: null, error_code: 'M205' },
    ]);
    const run = await lastRun();
    expect(run).toMatchObject({ outcome: 'blocked', blocked: { nodeId: 'mask' }, masked: 0 });
    expect(run.steps[1].detail).toMatchObject({ failed: reason, blocked: true });
  }

  it('stops the request on a 500 when the step is set to stop', async () => {
    brokenStatus = 500;
    await saveWorkflow(app, masking(brokenId, 'block'));

    await expectStopped('http_500');

    // A service that is briefly away gets one second try.
    expect(broken).toHaveLength(2);
  });

  it('lets the request through on a 500 when the step is set to let through', async () => {
    brokenStatus = 500;
    await saveWorkflow(app, masking(brokenId, 'continue'));

    const res = await caller(app, says(ASKED)).expect(200);

    expect(broken).toHaveLength(2);
    expect(provider.calls).toHaveLength(1);
    // Nothing was masked: the provider gets the request as the caller sent it.
    expect(provider.calls[0].body.messages).toEqual([{ role: 'user', content: ASKED }]);
    expect(res.body.choices[0].message.content).toBe(`Done: ${ASKED}`);
    expect(res.headers['x-manifest-workflow-path']).toBe('start>mask>model');
    expect(res.headers['x-manifest-workflow-masked']).toBeUndefined();
    const run = await lastRun();
    expect(run).toMatchObject({ outcome: 'model', masked: 0 });
    expect(run.steps[1].detail).toMatchObject({ failed: 'http_500' });
  });

  it('stops the request when the connection of the step is gone from the database', async () => {
    const goneId = await connect('Presidio that goes away', 'http://presidio-gone.test:5002');
    await saveWorkflow(app, masking(goneId, 'continue'));
    // The API refuses to delete a connection a workflow uses: only the database can lose it.
    await ds.query(`DELETE FROM guardrail_connections WHERE id = $1`, [goneId]);
    forgetRouting(app);

    // Stopped as a step that could not check (M205), not as a workflow that cannot run (M206).
    await expectStopped('not_found');

    expect(outside.unrouted).toEqual([]);
  });

  it.each(['block', 'continue'] as const)(
    'stops the request on a 400 when the step is set to %s: the caller could cause that failure',
    async (onError) => {
      brokenStatus = 400;
      await saveWorkflow(app, masking(brokenId, onError));

      await expectStopped('http_400');

      // A refusal is not tried again.
      expect(broken).toHaveLength(1);
    },
  );
});
