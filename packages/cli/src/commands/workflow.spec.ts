import * as fs from 'fs';
import * as path from 'path';
import { run, USAGE } from '../index';
import { fetchStub, makeIo } from '../../test/helpers';

const HOST = 'http://localhost:2099';
const BASE = `${HOST}/api/v1/routing/my-app/workflow`;
const DEFINITION = { version: 1, start: 'request', nodes: [{ id: 'request', type: 'start' }] };
const SAVED_AT = '2026-12-30T10:00:00.000Z';
const STATE = {
  enabled: false,
  saved: true,
  definition: DEFINITION,
  issues: [],
  updated_at: SAVED_AT,
};

function authedIo(replies: Array<{ status: number; body: unknown }>, stdin?: string) {
  const stub = fetchStub(replies);
  const io = makeIo({
    env: { MANIFEST_URL: HOST, MANIFEST_API_KEY: 'env-key' },
    fetchImpl: stub.impl,
    stdin,
  });
  return { io, calls: stub.calls };
}

const sent = (call: { body?: string }) => JSON.parse(String(call.body));

function writeFile(io: { configDir: string }, name: string, content: string): string {
  const file = path.join(io.configDir, name);
  fs.writeFileSync(file, content);
  return file;
}

describe('workflow', () => {
  it('is in the help, with the flags the commands accept', () => {
    expect(USAGE).toContain('mnfst workflow set <agent> --file <definition.json|->');
    expect(USAGE).toMatch(/workflow test <agent> --message <text>[^\n]*--metadata <key=value>/);
    expect(USAGE).toContain('mnfst workflow runs <agent> [--limit <1-50>]');
  });

  it('show prints the workflow of the key, whose name is slugified', async () => {
    const { io, calls } = authedIo([{ status: 200, body: STATE }]);
    expect(await run(io, ['workflow', 'show', 'My App'])).toBe(0);
    expect(calls[0]).toMatchObject({ url: BASE, method: 'GET' });
    expect(io.lastJson()).toEqual(STATE);
  });

  it('show needs a key', async () => {
    const { io, calls } = authedIo([]);
    expect(await run(io, ['workflow', 'show'])).toBe(1);
    expect(io.lastJson()).toMatchObject({ error: 'missing_argument' });
    expect(calls).toHaveLength(0);
  });

  describe('set', () => {
    it('reads the current updated_at, then saves the definition of the file with it', async () => {
      const saved = { ...STATE, updated_at: '2026-12-30T11:00:00.000Z' };
      const { io, calls } = authedIo([
        { status: 200, body: STATE },
        { status: 200, body: saved },
      ]);
      const file = writeFile(io, 'wf.json', JSON.stringify(DEFINITION));
      expect(await run(io, ['workflow', 'set', 'my-app', '--file', file])).toBe(0);
      expect(calls.map((call) => call.method)).toEqual(['GET', 'PUT']);
      expect(calls[1].url).toBe(BASE);
      expect(sent(calls[1])).toEqual({ definition: DEFINITION, updated_at: SAVED_AT });
      expect(io.lastJson()).toEqual(saved);
    });

    it('takes what workflow show printed, from stdin, and sends null for a workflow never saved', async () => {
      const { io, calls } = authedIo(
        [
          { status: 200, body: { ...STATE, saved: false, updated_at: null } },
          { status: 200, body: STATE },
        ],
        JSON.stringify(STATE),
      );
      expect(await run(io, ['workflow', 'set', 'my-app', '--file', '-'])).toBe(0);
      expect(sent(calls[1])).toEqual({ definition: DEFINITION, updated_at: null });
    });

    it('surfaces the conflict when the workflow changed in between', async () => {
      const { io } = authedIo([
        { status: 200, body: STATE },
        {
          status: 409,
          body: { statusCode: 409, error: 'Conflict', message: 'This workflow was changed' },
        },
      ]);
      const file = writeFile(io, 'wf.json', JSON.stringify(DEFINITION));
      expect(await run(io, ['workflow', 'set', 'my-app', '--file', file])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'conflict',
        message: 'This workflow was changed',
        status: 409,
      });
    });

    it('surfaces the validation message of an invalid definition', async () => {
      const { io } = authedIo([
        { status: 200, body: STATE },
        {
          status: 400,
          body: { statusCode: 400, error: 'Bad Request', message: 'A workflow needs a start step' },
        },
      ]);
      const file = writeFile(io, 'wf.json', '{"version":1}');
      expect(await run(io, ['workflow', 'set', 'my-app', '--file', file])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        message: 'A workflow needs a start step',
        status: 400,
      });
    });

    it.each([
      ['a missing file', undefined, 'file_not_found'],
      ['a file that is not JSON', '{nope', 'invalid_json'],
      ['a file that holds a list', '[1,2]', 'invalid_definition'],
    ])('refuses %s before any call', async (_what, content, error) => {
      const { io, calls } = authedIo([]);
      const file =
        content === undefined
          ? path.join(io.configDir, 'missing.json')
          : writeFile(io, 'bad.json', content);
      expect(await run(io, ['workflow', 'set', 'my-app', '--file', file])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error });
      expect(calls).toHaveLength(0);
    });

    it('refuses stdin that is not JSON, and a call without --file', async () => {
      const { io, calls } = authedIo([], 'not json');
      expect(await run(io, ['workflow', 'set', 'my-app', '--file', '-'])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'invalid_json',
        message: 'The input is not valid JSON',
      });
      expect(await run(io, ['workflow', 'set', 'my-app'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_flag' });
      expect(calls).toHaveLength(0);
    });
  });

  describe('enable and disable', () => {
    it.each([
      ['enable', true],
      ['disable', false],
    ])(
      '%s writes the steps back as read, with the switch and updated_at',
      async (verb, enabled) => {
        const { io, calls } = authedIo([
          { status: 200, body: STATE },
          { status: 200, body: { ...STATE, enabled } },
        ]);
        expect(await run(io, ['workflow', verb, 'my-app'])).toBe(0);
        expect(calls[1]).toMatchObject({ url: BASE, method: 'PUT' });
        expect(sent(calls[1])).toEqual({ definition: DEFINITION, enabled, updated_at: SAVED_AT });
        expect(io.lastJson()).toMatchObject({ enabled });
      },
    );

    it('refuses to switch a workflow whose saved steps cannot be read', async () => {
      const { io, calls } = authedIo([{ status: 200, body: { ...STATE, problem: 'unreadable' } }]);
      expect(await run(io, ['workflow', 'enable', 'my-app'])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'workflow_unreadable',
        hint: 'Save a definition first: mnfst workflow set my-app --file <definition.json>',
      });
      expect(calls).toHaveLength(1);
    });

    it('surfaces what must be fixed before the workflow can be switched on', async () => {
      const { io } = authedIo([
        { status: 200, body: STATE },
        {
          status: 400,
          body: { statusCode: 400, error: 'Bad Request', message: 'Fix this before switching' },
        },
      ]);
      expect(await run(io, ['workflow', 'enable', 'my-app'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ message: 'Fix this before switching' });
    });
  });

  describe('test', () => {
    const RESULT = { outcome: 'model', steps: [], preview: { sent: 'hi', restored: null } };

    it('sends the message with its metadata and headers', async () => {
      const { io, calls } = authedIo([{ status: 200, body: RESULT }]);
      const argv = ['workflow', 'test', 'my-app', '--message', 'hi'];
      argv.push('--metadata', 'private=true', '--metadata', 'team=growth', '--header', 'x-a=b');
      expect(await run(io, argv)).toBe(0);
      expect(calls[0]).toMatchObject({ url: `${BASE}/test`, method: 'POST' });
      expect(sent(calls[0])).toEqual({
        message: 'hi',
        metadata: { private: 'true', team: 'growth' },
        headers: { 'x-a': 'b' },
      });
      expect(io.lastJson()).toEqual(RESULT);
    });

    it('tests a draft from a file without saving it', async () => {
      const { io, calls } = authedIo([{ status: 200, body: RESULT }]);
      const file = writeFile(io, 'draft.json', JSON.stringify(DEFINITION));
      expect(await run(io, ['workflow', 'test', 'my-app', '--message', 'hi', '--file', file])).toBe(
        0,
      );
      expect(sent(calls[0])).toEqual({
        message: 'hi',
        metadata: {},
        headers: {},
        definition: DEFINITION,
      });
    });

    it('exits 0 for a blocked message and 1 for a broken workflow', async () => {
      const blocked = authedIo([{ status: 200, body: { ...RESULT, outcome: 'blocked' } }]);
      expect(await run(blocked.io, ['workflow', 'test', 'my-app', '--message', 'hi'])).toBe(0);
      const broken = authedIo([{ status: 200, body: { ...RESULT, outcome: 'error' } }]);
      expect(await run(broken.io, ['workflow', 'test', 'my-app', '--message', 'hi'])).toBe(1);
      expect(broken.io.lastJson()).toMatchObject({ outcome: 'error' });
      const empty = authedIo([{ status: 200, body: null }]);
      expect(await run(empty.io, ['workflow', 'test', 'my-app', '--message', 'hi'])).toBe(0);
    });

    it('surfaces the plan gate', async () => {
      const { io } = authedIo([
        {
          status: 402,
          body: { statusCode: 402, message: '[Manifest M204] Subscription required' },
        },
      ]);
      expect(await run(io, ['workflow', 'test', 'my-app', '--message', 'hi'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ status: 402 });
    });

    it('refuses a missing message and a malformed pair before any call', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['workflow', 'test', 'my-app'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_flag' });
      expect(
        await run(io, ['workflow', 'test', 'my-app', '--message', 'hi', '--header', 'x']),
      ).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'invalid_flag',
        message: '--header expects <key>=<value>, got "x"',
      });
      expect(calls).toHaveLength(0);
    });
  });

  describe('runs', () => {
    const RUN = { id: 'run-1', request_id: 'req-1', created_at: SAVED_AT, result: { steps: [] } };

    it('lists the last runs of a key, with the limit', async () => {
      const { io, calls } = authedIo([{ status: 200, body: [RUN] }]);
      expect(await run(io, ['workflow', 'runs', 'my-app', '--limit', '5'])).toBe(0);
      expect(calls[0]).toMatchObject({ url: `${BASE}/runs?limit=5`, method: 'GET' });
      expect(io.lastJson()).toEqual({ agent: 'my-app', runs: [RUN] });
      expect(await run(io, ['workflow', 'runs', 'my-app'])).toBe(0);
      expect(calls[1].url).toBe(`${BASE}/runs`);
    });

    it('answers the run of one request', async () => {
      const { io, calls } = authedIo([{ status: 200, body: { run: RUN } }]);
      expect(await run(io, ['workflow', 'runs', '--request', 'req/1'])).toBe(0);
      expect(calls[0].url).toBe(`${HOST}/api/v1/workflow-runs/by-request/req%2F1`);
      expect(io.lastJson()).toEqual({ run: RUN });
    });

    it.each([['0'], ['51'], ['five'], ['1.5']])('refuses --limit %s', async (limit) => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['workflow', 'runs', 'my-app', '--limit', limit])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'invalid_flag',
        message: '--limit must be an integer between 1 and 50',
      });
      expect(calls).toHaveLength(0);
    });

    it('refuses --request with a key or a limit, and a call with neither', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['workflow', 'runs', 'my-app', '--request', 'req-1'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'invalid_flag' });
      expect(await run(io, ['workflow', 'runs', '--request', 'req-1', '--limit', '2'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'invalid_flag' });
      expect(await run(io, ['workflow', 'runs'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_argument' });
      expect(calls).toHaveLength(0);
    });
  });
});
