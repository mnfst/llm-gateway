import { run, USAGE } from '../index';
import { GUARDRAIL_SERVICE_CATALOG } from '../guardrail-catalog.gen';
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
const namesOf = (json: unknown) =>
  (json as { connections: { name: string }[] }).connections.map((c) => c.name);

describe('guardrail', () => {
  it('is in the help, and the help never offers the API key as an argument', () => {
    expect(USAGE).toMatch(/guardrail connect <service> --name <name>[^\n]*--credential-stdin/);
    expect(USAGE).toMatch(/guardrail remove <name-or-id> --yes/);
    expect(USAGE).not.toMatch(/guardrail[^\n]*--api-key/);
  });

  describe('list', () => {
    it('lists the connections with their kind', async () => {
      const { io, calls } = authedIo([LIST]);
      expect(await run(io, ['guardrail', 'list'])).toBe(0);
      expect(calls[0]).toMatchObject({ url: BASE, method: 'GET' });
      expect(io.lastJson()).toEqual({
        connections: [
          { ...LLAMA, kind: 'guardrail' },
          { ...DECIDER, kind: 'decision' },
          { ...RETIRED, kind: 'guardrail' },
        ],
      });
    });

    it('filters by kind, and reads an answer that is not a list as no connection', async () => {
      const { io } = authedIo([LIST, LIST, { status: 200, body: null }]);
      expect(await run(io, ['guardrail', 'list', '--kind', 'decision'])).toBe(0);
      expect(namesOf(io.lastJson())).toEqual(['Decider']);
      expect(await run(io, ['guardrail', 'list', '--kind', 'guardrail'])).toBe(0);
      expect(namesOf(io.lastJson())).toEqual(['Llama Guard', 'Old']);
      expect(await run(io, ['guardrail', 'list'])).toBe(0);
      expect(io.lastJson()).toEqual({ connections: [] });
    });

    it('refuses an unknown kind before any call', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['guardrail', 'list', '--kind', 'model'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'invalid_flag' });
      expect(calls).toHaveLength(0);
    });
  });

  describe('catalog', () => {
    it('prints every connectable service without a call or a credential', async () => {
      const io = makeIo();
      expect(await run(io, ['guardrail', 'catalog'])).toBe(0);
      const json = io.lastJson() as { services: { id: string }[]; categories: { id: string }[] };
      expect(json.services).toHaveLength(GUARDRAIL_SERVICE_CATALOG.length);
      expect(json.categories.map((category) => category.id)).toContain('data_protection');
      expect(await run(io, ['guardrail', 'catalog', '--kind', 'decision'])).toBe(0);
      const decisions = io.lastJson() as { services: { kind: string }[] };
      expect(decisions.services.length).toBeGreaterThan(0);
      expect(decisions.services.every((service) => service.kind === 'decision')).toBe(true);
    });
  });

  describe('connect', () => {
    it('connects a service with its settings and the key read from the environment', async () => {
      const { io, calls } = authedIo([{ status: 201, body: LLAMA }], {
        env: { GROQ_KEY: 'gsk_secret' },
      });
      const argv = ['guardrail', 'connect', 'llama_guard', '--name', 'Llama Guard'];
      argv.push('--setting', 'baseUrl=https://api.groq.com/openai/v1', '--setting', 'model=lg');
      argv.push('--credential-env', 'GROQ_KEY');
      expect(await run(io, argv)).toBe(0);
      expect(calls[0]).toMatchObject({ url: BASE, method: 'POST' });
      expect(sent(calls[0])).toEqual({
        provider: 'llama_guard',
        name: 'Llama Guard',
        settings: { baseUrl: 'https://api.groq.com/openai/v1', model: 'lg' },
        api_key: 'gsk_secret',
      });
      expect(io.lastJson()).toEqual(LLAMA);
      expect(io.lines.join('\n')).not.toContain('gsk_secret');
    });

    it('reads the key from stdin', async () => {
      const { io, calls } = authedIo([{ status: 201, body: DECIDER }], { stdin: 'vck_secret\n' });
      const argv = ['guardrail', 'connect', 'vercel_ai_gateway', '--name', 'Decider'];
      expect(
        await run(io, [...argv, '--setting', 'model=typesafe-ai/jev', '--credential-stdin']),
      ).toBe(0);
      expect(sent(calls[0]).api_key).toBe('vck_secret');
    });

    it('sends no key for a service that works without one', async () => {
      const { io, calls } = authedIo([{ status: 201, body: {} }]);
      const argv = ['guardrail', 'connect', 'presidio', '--name', 'PII'];
      expect(await run(io, [...argv, '--setting', 'baseUrl=http://localhost:5002'])).toBe(0);
      expect(sent(calls[0])).toEqual({
        provider: 'presidio',
        name: 'PII',
        settings: { baseUrl: 'http://localhost:5002' },
      });
    });

    it('asks for the key of a service that needs one: both flags named in a script', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['guardrail', 'connect', 'lakera_guard', '--name', 'Lakera'])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'credential_source_required',
        hint: 'Secrets are never accepted as command-line arguments',
      });
      expect(calls).toHaveLength(0);
    });

    it('prompts for the key of a service that needs one on a terminal, input hidden', async () => {
      const readSecret = jest.fn().mockResolvedValue('lak_secret');
      const { io, calls } = authedIo([{ status: 201, body: {} }], { isTTY: true, readSecret });
      expect(await run(io, ['guardrail', 'connect', 'lakera_guard', '--name', 'Lakera'])).toBe(0);
      expect(readSecret).toHaveBeenCalledWith('Paste the API key (input hidden): ');
      expect(sent(calls[0]).api_key).toBe('lak_secret');
    });

    it('refuses the key as an argument', async () => {
      const { io, calls } = authedIo([]);
      const argv = ['guardrail', 'connect', 'lakera_guard', '--name', 'Lakera'];
      expect(await run(io, [...argv, '--api-key', 'lak_secret'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'unknown_flag' });
      expect(calls).toHaveLength(0);
    });

    it('refuses an unknown service, a missing name and an unknown setting before any call', async () => {
      const { io, calls } = authedIo([]);
      expect(await run(io, ['guardrail', 'connect', 'nope', '--name', 'x'])).toBe(1);
      expect(io.lastJson()).toMatchObject({
        error: 'unknown_service',
        hint: 'Run mnfst guardrail catalog to list the guardrails and decision models',
      });
      expect(await run(io, ['guardrail', 'connect', 'presidio'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ error: 'missing_flag' });
      const argv = ['guardrail', 'connect', 'presidio', '--name', 'PII'];
      expect(await run(io, [...argv, '--setting', 'baseurl=http://localhost:5002'])).toBe(1);
      expect(io.lastJson()).toEqual({
        error: 'unknown_setting',
        message: 'Presidio has no setting "baseurl"',
        hint: 'Its settings: baseUrl, language, scoreThreshold',
      });
      expect(calls).toHaveLength(0);
    });

    it('surfaces what the server says is wrong with the settings', async () => {
      const { io } = authedIo([
        {
          status: 400,
          body: { statusCode: 400, error: 'Bad Request', message: 'Analyzer URL is required' },
        },
      ]);
      expect(await run(io, ['guardrail', 'connect', 'presidio', '--name', 'PII'])).toBe(1);
      expect(io.lastJson()).toMatchObject({ message: 'Analyzer URL is required', status: 400 });
    });
  });
});
