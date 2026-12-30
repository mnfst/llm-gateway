import { run } from '../index';
import { fetchStub, makeIo } from '../../test/helpers';

const HOST = 'http://localhost:2099';
const BASE = `${HOST}/api/v1/guardrails`;
const LLAMA = {
  id: 'g-1',
  provider: 'llama_guard',
  name: 'Llama Guard',
  settings: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-guard' },
  has_api_key: true,
  used_by: ['demo'],
};
const DECIDER = {
  id: 'g-2',
  provider: 'vercel_ai_gateway',
  name: 'Decider',
  settings: { model: 'typesafe-ai/jev' },
  has_api_key: true,
  used_by: [],
};
const RETIRED = { ...DECIDER, id: 'g-3', provider: 'gone', name: 'Old' };
const LIST = { status: 200, body: [LLAMA, DECIDER, RETIRED] };

interface IoOptions {
  env?: Record<string, string>;
  stdin?: string;
  isTTY?: boolean;
  readSecret?: (prompt: string) => Promise<string>;
}

function authedIo(replies: Array<{ status: number; body: unknown }>, options: IoOptions = {}) {
  const stub = fetchStub(replies);
  const io = makeIo({
    ...options,
    env: { MANIFEST_URL: HOST, MANIFEST_API_KEY: 'env-key', ...options.env },
    fetchImpl: stub.impl,
  });
  return { io, calls: stub.calls };
}

const sent = (call: { body?: string }) => JSON.parse(String(call.body));

describe('guardrail update, remove, test', () => {
  describe('update', () => {
    it('finds the connection by name and keeps the settings that are not named', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: LLAMA }]);
      const argv = ['guardrail', 'update', 'llama guard', '--setting', 'model=lg-4'];
      expect(await run(io, [...argv, '--setting', 'ignoreCategories='])).toBe(0);
      expect(calls[1]).toMatchObject({ url: `${BASE}/g-1`, method: 'PATCH' });
      expect(sent(calls[1])).toEqual({
        settings: {
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'lg-4',
          ignoreCategories: '',
        },
      });
      expect(io.lastJson()).toEqual(LLAMA);
    });

    it('finds the connection by id, renames it and replaces its key', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: DECIDER }], {
        env: { NEW_KEY: 'vck_new' },
      });
      const argv = ['guardrail', 'update', 'g-2', '--name', 'Judge', '--credential-env', 'NEW_KEY'];
      expect(await run(io, argv)).toBe(0);
      expect(calls[1].url).toBe(`${BASE}/g-2`);
      expect(sent(calls[1])).toEqual({ name: 'Judge', api_key: 'vck_new' });
    });

    it('removes the stored key', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: LLAMA }]);
      expect(await run(io, ['guardrail', 'update', 'g-1', '--remove-credential'])).toBe(0);
      expect(sent(calls[1])).toEqual({ api_key: null });
    });

    it('leaves the settings of a service that left the catalogue to the server', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: RETIRED }]);
      expect(await run(io, ['guardrail', 'update', 'Old', '--setting', 'anything=x'])).toBe(0);
      expect(sent(calls[1]).settings).toMatchObject({ anything: 'x' });
    });

    it('refuses nothing to change, and a new key with --remove-credential, before any call', async () => {
      const { io, calls } = authedIo([], { stdin: 'k' });
      expect(await run(io, ['guardrail', 'update', 'g-1'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'nothing_to_update' });
      const argv = ['guardrail', 'update', 'g-1', '--remove-credential', '--credential-stdin'];
      expect(await run(io, argv)).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'invalid_flag' });
      expect(await run(io, ['guardrail', 'update', '--name', 'x'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_argument' });
      expect(calls).toHaveLength(0);
    });

    it('refuses an unknown connection and an unknown setting without a write', async () => {
      const { io, calls } = authedIo([LIST]);
      expect(await run(io, ['guardrail', 'update', 'nope', '--name', 'x'])).toBe(1);
      expect(io.lastJson()).toEqual({
        error: 'not_found',
        message: 'No connection "nope"',
        hint: 'See mnfst guardrail list',
        status: 404,
      });
      expect(await run(io, ['guardrail', 'update', 'Decider', '--setting', 'baseUrl=x'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'unknown_setting' });
      expect(calls.every((call) => call.method === 'GET')).toBe(true);
    });
  });

  describe('remove', () => {
    it('removes the named connection with --yes', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: { ok: true } }]);
      expect(await run(io, ['guardrail', 'remove', 'Decider', '--yes'])).toBe(0);
      expect(calls[1]).toMatchObject({ url: `${BASE}/g-2`, method: 'DELETE' });
      expect(io.lastJson()).toEqual({ ok: true, removed: { id: 'g-2', name: 'Decider' } });
    });

    it('refuses without --yes, naming the connection', async () => {
      const { io, calls } = authedIo([LIST]);
      expect(await run(io, ['guardrail', 'remove', 'g-2'])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'confirmation_required',
        message: 'Refusing to remove the connection "Decider" without --yes',
      });
      expect(calls).toHaveLength(1);
    });

    it('surfaces why a connection a workflow uses is kept', async () => {
      const { io } = authedIo([
        LIST,
        {
          status: 409,
          body: { statusCode: 409, error: 'Conflict', message: '"Llama Guard" is used by demo' },
        },
      ]);
      expect(await run(io, ['guardrail', 'remove', 'g-1', '--yes'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'conflict', status: 409 });
    });
  });

  describe('test', () => {
    const PASSED = { ok: true, duration_ms: 12, result: { flagged: true }, answer: null };

    it('checks a text with the named connection', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: PASSED }]);
      expect(await run(io, ['guardrail', 'test', 'Llama Guard', '--text', 'hello'])).toBe(0);
      expect(calls[1]).toMatchObject({ url: `${BASE}/g-1/test`, method: 'POST' });
      expect(sent(calls[1])).toEqual({ text: 'hello' });
      expect(io.lastJson()).toEqual(PASSED);
    });

    it('asks a decision model a question about an answer', async () => {
      const { io, calls } = authedIo([LIST, { status: 200, body: PASSED }]);
      const argv = ['guardrail', 'test', 'Decider', '--text', 'Sure, refunded.'];
      expect(await run(io, [...argv, '--phase', 'response', '--question', 'Is it a refund?'])).toBe(
        0,
      );
      expect(sent(calls[1])).toEqual({
        text: 'Sure, refunded.',
        phase: 'response',
        question: 'Is it a refund?',
      });
    });

    it('exits 1 when the check could not run, and still prints why', async () => {
      const failed = { ok: false, duration_ms: 3, result: null, answer: null, error: 'Timed out' };
      const { io } = authedIo([LIST, { status: 200, body: failed }]);
      expect(await run(io, ['guardrail', 'test', 'g-1', '--text', 'hello'])).toBe(1);
      expect(io.lastJson()).toEqual(failed);
      const empty = authedIo([LIST, { status: 200, body: null }]);
      expect(await run(empty.io, ['guardrail', 'test', 'g-1', '--text', 'hello'])).toBe(0);
    });

    it('refuses a missing text and an unknown phase before any call', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['guardrail', 'test', 'g-1'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_flag' });
      expect(await run(io, ['guardrail', 'test', 'g-1', '--text', 'x', '--phase', 'before'])).toBe(
        1,
      );
      expect(io.lastJson()).toMatchObject({ error: 'invalid_flag' });
      expect(calls).toHaveLength(0);
    });
  });
});
