/**
 * The workflow of a key, through its HTTP routes and the real database: what
 * a key without one answers, saving, what cannot be switched on, two people
 * saving at once, and what a copy of the key gets.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { WorkflowDefinition } from 'manifest-shared';
import { createTestApp, TEST_AGENT_ID } from './helpers';
import {
  AGENT_NAME,
  block,
  caller,
  closeApp,
  model,
  owner,
  says,
  start,
  workflow,
} from './workflow-helpers';

const ROUTE = `/api/v1/routing/${AGENT_NAME}/workflow`;
const OTHER_USER = 'workflow-other-user';

let app: INestApplication;
let ds: DataSource;

/** Request, then a model: complete. */
const plain = (): WorkflowDefinition => workflow(start('model'), model());
/** A Block step without the answer to send: a draft that cannot run. */
const unfinished = (): WorkflowDefinition => workflow(start('stop'), block('stop', ''));

async function storedRow(agentId = TEST_AGENT_ID) {
  const rows = await ds.query<Array<{ enabled: boolean; definition: WorkflowDefinition }>>(
    `SELECT enabled, definition FROM agent_workflows WHERE agent_id = $1`,
    [agentId],
  );
  return rows[0];
}

beforeAll(async () => {
  app = await createTestApp();
  ds = app.get(DataSource);
}, 60000);

afterAll(async () => {
  await closeApp(app);
});

describe('Workflow of a key: storage', () => {
  it('answers the default workflow, not saved, for a key that never had one', async () => {
    const res = await owner(app, 'get', ROUTE).expect(200);

    expect(res.body).toMatchObject({ enabled: false, saved: false, issues: [], updated_at: null });
    expect(res.body.definition.nodes.map((node: { type: string }) => node.type)).toEqual([
      'start',
      'inference',
    ]);
    expect(await storedRow()).toBeUndefined();
  });

  it('refuses a workflow the parser cannot read, and stores nothing', async () => {
    const res = await owner(app, 'put', ROUTE)
      .send({ definition: { version: 1, start: 'start', nodes: [] } })
      .expect(400);

    expect(res.body.message).toBe('A workflow needs steps');
    expect(await storedRow()).toBeUndefined();
  });

  it('saves a workflow, switched off unless asked, and gives it back', async () => {
    const saved = await owner(app, 'put', ROUTE).send({ definition: plain() }).expect(200);

    expect(saved.body).toMatchObject({ enabled: false, saved: true, issues: [] });
    expect(typeof saved.body.updated_at).toBe('string');
    const read = await owner(app, 'get', ROUTE).expect(200);
    expect(read.body).toEqual(saved.body);
    expect(await storedRow()).toMatchObject({ enabled: false, definition: plain() });
  });

  it('keeps an unfinished draft, with what is left to fix', async () => {
    const res = await owner(app, 'put', ROUTE).send({ definition: unfinished() }).expect(200);

    expect(res.body.enabled).toBe(false);
    expect(res.body.issues).toEqual([
      {
        nodeId: 'stop',
        port: null,
        code: 'missing_message',
        message: 'stop: write the answer to send',
      },
    ]);
  });

  it('refuses to switch on a workflow that has something left to fix, and writes nothing', async () => {
    await owner(app, 'put', ROUTE).send({ definition: plain() }).expect(200);

    const res = await owner(app, 'put', ROUTE)
      .send({ definition: unfinished(), enabled: true })
      .expect(400);

    expect(res.body.message).toBe(
      'Fix this before switching the workflow on: stop: write the answer to send.',
    );
    expect(await storedRow()).toMatchObject({ enabled: false, definition: plain() });
  });

  it('refuses a step that names a connection the account does not have', async () => {
    const guarded = workflow(
      start('guard'),
      {
        id: 'guard',
        type: 'guard',
        label: 'Mask',
        guardrail: {
          id: 'not-a-connection',
          provider: 'presidio',
          timeoutMs: 2000,
          onError: 'block',
        },
        action: 'mask',
        reads: 'conversation',
        message: '',
        outputs: { next: 'model' },
      },
      model(),
    );

    const res = await owner(app, 'put', ROUTE).send({ definition: guarded }).expect(400);

    expect(res.body.message).toBe(
      'Mask: this guardrail is no longer connected. Choose another one.',
    );
  });

  it('switches a complete workflow on', async () => {
    const res = await owner(app, 'put', ROUTE)
      .send({ definition: plain(), enabled: true })
      .expect(200);

    expect(res.body.enabled).toBe(true);
    expect((await storedRow()).enabled).toBe(true);
    // A save that does not say keeps the switch where it is.
    const again = await owner(app, 'put', ROUTE).send({ definition: plain() }).expect(200);
    expect(again.body.enabled).toBe(true);
  });

  it('answers 409 to a save made from a stale copy, and writes nothing', async () => {
    const loaded = (await owner(app, 'get', ROUTE).expect(200)).body.updated_at as string;
    const blocking = workflow(start('stop'), block('stop', 'Not today.'));
    // Someone else saves in between.
    const theirs = await owner(app, 'put', ROUTE)
      .send({ definition: plain(), enabled: false, updated_at: loaded })
      .expect(200);
    expect(theirs.body.updated_at).not.toBe(loaded);

    const stale = await owner(app, 'put', ROUTE)
      .send({ definition: blocking, enabled: true, updated_at: loaded })
      .expect(409);

    expect(stale.body.message).toBe(
      'This workflow was changed since you opened it. Reload it and apply your changes again.',
    );
    expect(await storedRow()).toMatchObject({ enabled: false, definition: plain() });
    // Null means "I saw no saved workflow": stale too, now that there is one.
    await owner(app, 'put', ROUTE).send({ definition: blocking, updated_at: null }).expect(409);
    // The date of the last save goes through.
    await owner(app, 'put', ROUTE)
      .send({ definition: blocking, updated_at: theirs.body.updated_at })
      .expect(200);
    expect((await storedRow()).definition).toEqual(blocking);
  });

  it('copies the workflow, switched on or off like the source, when the key is duplicated', async () => {
    const blocking = workflow(start('stop'), block('stop', 'Not today.'));
    await owner(app, 'put', ROUTE).send({ definition: blocking, enabled: true }).expect(200);

    const preview = await owner(app, 'get', `/api/v1/agents/${AGENT_NAME}/duplicate-preview`);
    expect(preview.body.copied.workflow).toBe(1);
    const copy = await owner(app, 'post', `/api/v1/agents/${AGENT_NAME}/duplicate`)
      .send({ name: 'workflow-copy' })
      .expect(201);

    expect(copy.body.copied.workflow).toBe(1);
    expect(await storedRow(copy.body.agent.id)).toEqual({ enabled: true, definition: blocking });
    const read = await owner(app, 'get', '/api/v1/routing/workflow-copy/workflow').expect(200);
    expect(read.body).toMatchObject({ enabled: true, saved: true, definition: blocking });
    // The copy's own key is served by the copied workflow.
    const answer = await caller(app, says('Hello'), { key: copy.body.apiKey }).expect(200);
    expect(answer.body.choices[0].message.content).toBe('Not today.');
    expect(answer.headers['x-manifest-workflow-blocked-by']).toBe('stop');
  });

  it('keeps one of two saves made at once from the same loaded workflow', async () => {
    const loaded = (await owner(app, 'get', ROUTE).expect(200)).body.updated_at;
    const save = () => owner(app, 'put', ROUTE).send({ definition: plain(), updated_at: loaded });

    const answers = await Promise.all([save(), save()]);

    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
  });

  it('says so when the stored steps can no longer be read, and keeps the switch where it is', async () => {
    await ds.query(`UPDATE agent_workflows SET definition = $1::jsonb WHERE agent_id = $2`, [
      JSON.stringify({ version: 99, nodes: [] }),
      TEST_AGENT_ID,
    ]);

    const res = await owner(app, 'get', ROUTE).expect(200);

    expect(res.body).toMatchObject({ enabled: true, saved: true, issues: [] });
    expect(res.body.problem).toContain('Its saved steps can no longer be read');
    expect(res.body.definition.nodes).toHaveLength(2);
  });

  it('never shows or changes the workflow of another account', async () => {
    // The other user gets an account of their own with their first key.
    await owner(app, 'post', '/api/v1/agents', OTHER_USER).send({ name: 'other-key' }).expect(201);
    const before = await storedRow();

    await owner(app, 'get', ROUTE, OTHER_USER).expect(404);
    await owner(app, 'put', ROUTE, OTHER_USER).send({ definition: plain() }).expect(404);

    expect(await storedRow()).toEqual(before);
  });
});
