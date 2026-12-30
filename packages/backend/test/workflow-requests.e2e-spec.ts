/**
 * A key's workflow on real requests: a step that stops a request before the
 * model, the branch that lets it through, a key without a workflow, and a
 * saved workflow that can no longer run.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { WorkflowNode } from 'manifest-shared';
import { TEST_AGENT_ID } from './helpers';
import {
  AGENT_NAME,
  Outside,
  StubCall,
  attemptRows,
  block,
  bootWorkflowApp,
  caller,
  clearTraffic,
  closeApp,
  deleteWorkflow,
  forgetRouting,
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

const TAG_MESSAGE = 'Keys of the sandbox cannot call a model.';
const METADATA_MESSAGE = 'This plan does not include the assistant.';
const M206 =
  "[🦚 Manifest M206] This key's workflow could not run, so the request was stopped. " +
  'Open the Routing tab of the key to see why. See https://manifest.build/docs/errors/M206/';
/** The row a refusal of Manifest leaves in `agent_messages`: no provider was called. */
const refusalRow = (code: string) => [{ status: 'failed', provider: null, error_code: code }];

let app: INestApplication;
let ds: DataSource;
let provider: { calls: StubCall[] };
const outside = new Outside();

const condition = (
  id: string,
  source: 'tag' | 'metadata',
  key: string,
  value: string,
  whenTrue: string,
  whenFalse: string,
): WorkflowNode => ({
  id,
  type: 'condition',
  label: id,
  rules: [{ id: 'yes', label: '', source, key, operator: 'equals', value }],
  outputs: { yes: whenTrue, else: whenFalse },
});

/** The tag of the key first (the caller cannot change it), then what the caller says of itself. */
const gate = () =>
  workflow(
    start('by-tag'),
    condition('by-tag', 'tag', 'env', 'sandbox', 'stop-tag', 'by-plan'),
    block('stop-tag', TAG_MESSAGE),
    condition('by-plan', 'metadata', 'plan', 'free', 'stop-plan', 'model'),
    block('stop-plan', METADATA_MESSAGE),
    model(),
  );

const tagKey = (tags: Record<string, string>) =>
  owner(app, 'patch', `/api/v1/agents/${AGENT_NAME}`).send({ tags }).expect(200);

const runs = (count: number) =>
  waitFor(
    () => runResults(ds),
    (rows) => rows.length >= count,
  );

beforeAll(async () => {
  ({ app, ds } = await bootWorkflowApp());
  provider = stubProvider(outside);
  outside.install();
}, 60000);

afterAll(async () => {
  outside.restore();
  await closeApp(app);
});

beforeEach(async () => {
  await clearTraffic(ds);
  provider.calls.length = 0;
});

describe('A key without a workflow', () => {
  it('is served as before: no workflow header, no run', async () => {
    const res = await caller(app, says('hello')).expect(200);

    expect(res.body.choices[0].message.content).toBe('ok');
    expect(res.headers['x-manifest-workflow-path']).toBeUndefined();
    expect(provider.calls).toHaveLength(1);
    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'success', error_code: null });
    expect(await runResults(ds)).toEqual([]);
  });

  it('is served as before once its saved workflow is deleted', async () => {
    await saveWorkflow(app, workflow(start('stop'), block('stop', 'No.')));
    const stopped = await caller(app, says('hello')).expect(200);
    expect(stopped.body.choices[0].message.content).toBe('No.');
    await clearTraffic(ds);
    await deleteWorkflow(app);

    const res = await caller(app, says('hello')).expect(200);

    expect(res.body.choices[0].message.content).toBe('ok');
    expect(res.headers['x-manifest-workflow-path']).toBeUndefined();
    await settledRequests(ds, 1);
    expect(await runResults(ds)).toEqual([]);
  });
});

describe('A step that stops the request before the model', () => {
  beforeAll(async () => {
    await saveWorkflow(app, gate());
  });

  afterAll(async () => {
    await tagKey({});
  });

  it('answers the message of the step reached through the metadata, and calls no provider', async () => {
    const res = await caller(app, says('hello', { metadata: { plan: 'free' } })).expect(200);

    expect(res.body.object).toBe('chat.completion');
    expect(res.body.choices[0].message).toEqual({ role: 'assistant', content: METADATA_MESSAGE });
    expect(res.headers['x-manifest-workflow-path']).toBe('start>by-tag:else>by-plan:yes>stop-plan');
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('stop-plan');
    expect(res.headers['x-manifest-workflow-outcome']).toBeUndefined();
    expect(provider.calls).toHaveLength(0);

    const requests = await settledRequests(ds, 1);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      status: 'failed',
      error_code: 'M205',
      error_message: METADATA_MESSAGE,
    });
    expect(await attemptRows(ds, 1)).toEqual(refusalRow('M205'));
    const [run] = await runs(1);
    expect(run.request_id).toBe(requests[0].id);
    expect(run.result).toMatchObject({
      outcome: 'blocked',
      blocked: { nodeId: 'stop-plan', message: METADATA_MESSAGE },
      inferenceNodeId: null,
      error: null,
    });
    expect(run.result.steps.map((step) => `${step.nodeId}:${step.output}`)).toEqual([
      'start:next',
      'by-tag:else',
      'by-plan:yes',
      'stop-plan:null',
    ]);
  });

  it('reads the metadata from a header too, and answers a stream as a stream', async () => {
    const res = await caller(app, says('hello', { stream: true }), {
      headers: { 'x-manifest-metadata-plan': 'free' },
    }).expect(200);

    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(streamedText(res.text)).toBe(METADATA_MESSAGE);
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('stop-plan');
    expect(provider.calls).toHaveLength(0);
    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205' });
  });

  it('stops on a tag of the key, in the format of the Anthropic Messages API', async () => {
    await tagKey({ env: 'sandbox' });

    const res = await caller(
      app,
      { model: 'auto', max_tokens: 32, messages: [{ role: 'user', content: 'hello' }] },
      { path: '/v1/messages' },
    ).expect(200);

    expect(res.body).toMatchObject({
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: TAG_MESSAGE }],
    });
    expect(res.headers['x-manifest-workflow-path']).toBe('start>by-tag:yes>stop-tag');
    expect(res.headers['x-manifest-workflow-blocked-by']).toBe('stop-tag');
    expect(provider.calls).toHaveLength(0);
    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M205', error_message: TAG_MESSAGE });
    await tagKey({});
  });

  it('lets the caller say nothing about a tag: only the key carries it', async () => {
    // A caller that names the tag in its metadata and in a header is still not in the sandbox.
    const res = await caller(app, says('hello', { metadata: { env: 'sandbox' } }), {
      headers: { 'x-manifest-metadata-env': 'sandbox', env: 'sandbox' },
    }).expect(200);

    expect(res.headers['x-manifest-workflow-path']).toBe('start>by-tag:else>by-plan:else>model');
    expect(provider.calls).toHaveLength(1);
  });

  it('reaches the model on the other branch and answers normally', async () => {
    const res = await caller(app, says('hello', { metadata: { plan: 'pro' } })).expect(200);

    expect(res.body.choices[0].message.content).toBe('ok');
    expect(res.headers['x-manifest-workflow-path']).toBe('start>by-tag:else>by-plan:else>model');
    expect(res.headers['x-manifest-workflow-blocked-by']).toBeUndefined();
    expect(provider.calls).toHaveLength(1);
    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'success', error_code: null });
    expect(await attemptRows(ds, 1)).toEqual([
      { status: 'success', provider: 'openai', error_code: null },
    ]);
    const [run] = await runs(1);
    expect(run.result).toMatchObject({ outcome: 'model', inferenceNodeId: 'model', blocked: null });
  });
});

describe('A saved workflow that cannot run', () => {
  /** What another version, or a hand in the database, could leave in the row of a workflow. */
  async function corrupt(definition: unknown): Promise<void> {
    await saveWorkflow(app, workflow(start('model'), model()));
    await ds.query(`UPDATE agent_workflows SET definition = $1::jsonb WHERE agent_id = $2`, [
      JSON.stringify(definition),
      TEST_AGENT_ID,
    ]);
    forgetRouting(app);
  }

  async function expectRefused(): Promise<void> {
    const res = await caller(app, says('hello')).expect(200);

    expect(res.body.choices[0].message.content).toBe(M206);
    expect(res.headers['x-manifest-workflow-blocked-by']).toBeUndefined();
    expect(provider.calls).toHaveLength(0);
    const [row] = await settledRequests(ds, 1);
    expect(row).toMatchObject({ status: 'failed', error_code: 'M206', error_message: M206 });
    expect(await attemptRows(ds, 1)).toEqual(refusalRow('M206'));

    const log = await owner(app, 'get', '/api/v1/messages?range=24h').expect(200);
    const listed = log.body.items.find((item: { id: string }) => item.id === row.id);
    expect(listed).toMatchObject({ error_code: 'M206', error_message: M206 });
  }

  it('refuses the request with M206 when its stored steps cannot be read', async () => {
    await corrupt({ version: 99, start: 'start', nodes: [] });

    await expectRefused();

    const [run] = await runs(1);
    expect(run.result.outcome).toBe('error');
    expect(run.result.error).toContain('Its saved steps can no longer be read');
  });

  it('refuses the request with M206 when a step is left without what it needs', async () => {
    await corrupt(workflow(start('stop'), block('stop', '')));

    await expectRefused();

    const [run] = await runs(1);
    expect(run.result).toMatchObject({
      outcome: 'error',
      error: 'stop: write the answer to send',
    });
  });

  it('serves the key again once the workflow is saved whole', async () => {
    await saveWorkflow(app, workflow(start('model'), model()));

    const res = await caller(app, says('hello')).expect(200);

    expect(res.body.choices[0].message.content).toBe('ok');
    expect(res.headers['x-manifest-workflow-path']).toBe('start>model');
  });
});
