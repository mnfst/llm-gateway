/**
 * What the dashboard reads and tries around a workflow: the test of the steps
 * on a sample message (the services are called, the model is not), the last
 * runs of a key and the steps of one request.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { WorkflowDefinition, WorkflowRunRecord } from 'manifest-shared';
import {
  AGENT_NAME,
  Outside,
  StubCall,
  block,
  bootWorkflowApp,
  caller,
  clearTraffic,
  closeApp,
  json,
  model,
  owner,
  runResults,
  saveWorkflow,
  says,
  settledRequests,
  start,
  stubProvider,
  waitFor,
  workflow,
} from './workflow-helpers';

const PRESIDIO_URL = 'http://presidio-runs.test:5002';
const ROUTE = `/api/v1/routing/${AGENT_NAME}/workflow`;
const OTHER_USER = 'workflow-runs-other-user';
const EMAIL = 'jane.doe@acme.io';

let app: INestApplication;
let ds: DataSource;
let provider: ReturnType<typeof stubProvider>;
let presidio: StubCall[];
let masking: WorkflowDefinition;
const outside = new Outside();

function analyze({ body }: StubCall): Response {
  const at = String(body.text).indexOf(EMAIL);
  if (at < 0) return json([]);
  return json([{ entity_type: 'EMAIL_ADDRESS', start: at, end: at + EMAIL.length, score: 0.99 }]);
}

const runsOf = async (query = ''): Promise<WorkflowRunRecord[]> =>
  (await owner(app, 'get', `${ROUTE}/runs${query}`).expect(200)).body;

beforeAll(async () => {
  ({ app, ds } = await bootWorkflowApp());
  provider = stubProvider(outside);
  provider.reply = (userText) => `Done: ${userText}`;
  presidio = outside.route(PRESIDIO_URL, analyze);
  outside.install();
  const connection = await owner(app, 'post', '/api/v1/guardrails')
    .send({ provider: 'presidio', name: 'Presidio', settings: { baseUrl: PRESIDIO_URL } })
    .expect(201);
  masking = workflow(
    start('mask'),
    {
      id: 'mask',
      type: 'guard',
      label: 'Mask',
      guardrail: {
        id: connection.body.id,
        provider: 'presidio',
        timeoutMs: 3000,
        onError: 'block',
      },
      action: 'mask',
      reads: 'conversation',
      message: '',
      outputs: { next: 'model' },
    },
    model('restore'),
    { id: 'restore', type: 'restore', label: 'Restore', outputs: { next: null } },
  );
  await saveWorkflow(app, masking);
  await owner(app, 'post', '/api/v1/agents', OTHER_USER).send({ name: 'other-key' }).expect(201);
}, 60000);

afterAll(async () => {
  outside.restore();
  await closeApp(app);
});

beforeEach(async () => {
  await clearTraffic(ds);
  for (const calls of [provider.calls, presidio]) calls.length = 0;
});

describe('Testing a workflow on a message', () => {
  it('runs the saved steps: the guardrail is called, the model is not, nothing is recorded', async () => {
    const res = await owner(app, 'post', `${ROUTE}/test`)
      .send({ message: `Mail ${EMAIL} now` })
      .expect(200);

    expect(res.body).toMatchObject({ outcome: 'model', masked: 1 });
    expect(res.body.preview.sent).toBe('Mail [EMAIL_1] now');
    expect(res.body.preview.restored).toContain(EMAIL);
    expect(res.body.steps.map((step: { nodeId: string }) => step.nodeId)).toEqual([
      'start',
      'mask',
      'model',
      'restore',
    ]);
    expect(presidio).toHaveLength(1);
    expect(provider.calls).toHaveLength(0);
    // A test is not a request of the key.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await settledRequests(ds, 0)).toEqual([]);
    expect(await runResults(ds)).toEqual([]);
  });

  it('runs a draft sent with the test, and leaves the saved workflow alone', async () => {
    const draft = workflow(start('stop'), block('stop', 'Not in this draft.'));
    const before = (await owner(app, 'get', ROUTE).expect(200)).body;

    const res = await owner(app, 'post', `${ROUTE}/test`)
      .send({ message: 'Hello', definition: draft })
      .expect(200);

    expect(res.body).toMatchObject({
      outcome: 'blocked',
      blocked: { nodeId: 'stop', message: 'Not in this draft.' },
      preview: null,
    });
    expect(before.definition).toMatchObject(masking);
    expect((await owner(app, 'get', ROUTE).expect(200)).body).toEqual(before);
  });

  it('asks for a message', async () => {
    const empty = await owner(app, 'post', `${ROUTE}/test`).send({ message: '  ' }).expect(400);
    expect(empty.body.message).toBe('Enter a message to test the workflow with');
  });

  it('tests the workflow worked out from the routing when the key has none saved', async () => {
    const none = await owner(app, 'post', '/api/v1/routing/other-key/workflow/test', OTHER_USER)
      .send({ message: 'Hello' })
      .expect(200);

    // Such a key goes straight to its default route.
    expect(none.body).toMatchObject({ outcome: 'model', inferenceNodeId: 'model', tier: null });
  });

  it('does not test the workflow of another account', async () => {
    await owner(app, 'post', `${ROUTE}/test`, OTHER_USER).send({ message: 'Hello' }).expect(404);
    expect(presidio).toHaveLength(0);
  });
});

describe('The runs of a key', () => {
  async function twoRequests(): Promise<string[]> {
    await caller(app, says(`Mail ${EMAIL} now`)).expect(200);
    await settledRequests(ds, 1);
    await caller(app, says('Nothing to hide')).expect(200);
    const rows = await settledRequests(ds, 2);
    await waitFor(
      () => runResults(ds),
      (runs) => runs.length >= 2,
    );
    return rows.map((row) => row.id);
  }

  it('lists the last runs, newest first, each tied to its request', async () => {
    const [first, second] = await twoRequests();

    const runs = await runsOf();

    expect(runs.map((run) => run.request_id)).toEqual([second, first]);
    expect(runs.map((run) => run.result.masked)).toEqual([0, 1]);
    expect(runs[1].result).toMatchObject({ outcome: 'model', masked: 1, restored: 1 });
    expect(Number.isNaN(Date.parse(runs[0].created_at))).toBe(false);
    // The trace holds counts, never the value that was masked.
    expect(JSON.stringify(runs)).not.toContain(EMAIL);
    expect((await runsOf('?limit=1')).map((run) => run.request_id)).toEqual([second]);
  });

  it('answers the steps of one request, to its account only', async () => {
    const [first] = await twoRequests();
    const path = `/api/v1/workflow-runs/by-request/${first}`;

    const mine = await owner(app, 'get', path).expect(200);
    expect(mine.body.run).toMatchObject({ request_id: first, result: { masked: 1 } });

    const theirs = await owner(app, 'get', path, OTHER_USER).expect(200);
    expect(theirs.body).toEqual({ run: null });
    await owner(app, 'get', `${ROUTE}/runs`, OTHER_USER).expect(404);
    const unknown = await owner(app, 'get', '/api/v1/workflow-runs/by-request/no-such-request');
    expect(unknown.body).toEqual({ run: null });
  });
});
