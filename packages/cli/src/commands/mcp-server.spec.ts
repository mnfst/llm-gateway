import { MCP_TOOL_CALL_STATUSES } from 'manifest-shared';
import { run } from '../index';
import { fetchStub, makeIo } from '../../test/helpers';
import { CALL_STATUSES } from './mcp-server';

const HOST = 'http://localhost:2099';
const SERVERS = { servers: [{ id: 'id-1', slug: 'github', name: 'GitHub' }] };

/** Runs one command against queued answers and gives back what it sent and printed. */
async function mnfst(
  argv: string[],
  replies: unknown[] = [{}],
  options: { env?: Record<string, string>; stdin?: string } = {},
) {
  const stub = fetchStub(replies.map((body) => ({ status: 200, body })));
  const io = makeIo({
    env: { MANIFEST_URL: HOST, MANIFEST_API_KEY: 'env-key', ...options.env },
    stdin: options.stdin,
    fetchImpl: stub.impl,
  });
  const code = await run(io, ['mcp-server', ...argv]);
  const calls = stub.calls.map(({ method, url, body }) => ({
    call: `${method} ${url.replace(`${HOST}/api/v1`, '')}`,
    ...(body ? { body: JSON.parse(body) } : {}),
  }));
  return { code, calls, out: io.lastJson() as Record<string, unknown>, text: io.lines.join('\n') };
}

const LOOKUP = { call: 'GET /mcp-servers' };
const ADD = ['add', '--name', 'GitHub', '--endpoint', 'https://x.test/mcp'];
const BASE = { name: 'GitHub', url: 'https://x.test/mcp' };

describe('mcp-server', () => {
  it('knows the statuses of the shared package', () => {
    expect(CALL_STATUSES).toEqual(MCP_TOOL_CALL_STATUSES);
  });

  it('lists the servers, or what one agent may use', async () => {
    const all = await mnfst(['list'], [SERVERS]);
    expect(all).toMatchObject({ code: 0, calls: [LOOKUP], out: SERVERS });
    const one = await mnfst(['list', '--agent', 'My App'], [SERVERS]);
    expect(one.calls).toEqual([{ call: 'GET /agents/my-app/mcp-servers' }]);
    expect(one.out).toEqual({ agent: 'my-app', ...SERVERS });
  });

  it.each(['github', 'id-1'])('gets a server by %s', async (ref) => {
    const { calls, out } = await mnfst(['get', ref], [SERVERS, { id: 'id-1', tools: [] }]);
    expect(calls).toEqual([LOOKUP, { call: 'GET /mcp-servers/id-1' }]);
    expect(out).toEqual({ id: 'id-1', tools: [] });
  });

  it('hides the values in the URL of a server', async () => {
    const server = { id: 'id-1', slug: 'github', url: 'https://x.test/mcp?key=s3cret' };
    const commands = [
      ['list'],
      ['get', 'github'],
      ['refresh', 'github'],
      ['disable', 'github', '--agent', 'a'],
    ];
    for (const argv of commands) {
      const { text } = await mnfst(argv, [{ servers: [server] }, server]);
      expect(text).toContain('https://x.test/mcp?key=hidden');
      expect(text).not.toContain('s3cret');
    }
  });

  it.each([
    ['list', '--agent', ''],
    ['calls', '--agent', ''],
    ['calls', '--server', ''],
  ])('refuses an empty filter rather than reading everything: %s %s', async (...argv) => {
    const { code } = await mnfst(argv, [{ ...SERVERS, items: [], next_cursor: null }]);
    expect(code).toBe(1);
  });

  it('says when no server has this id or prefix', async () => {
    const { code, out } = await mnfst(['get', 'nope'], [SERVERS]);
    expect(code).toBe(1);
    expect(out).toMatchObject({ error: 'not_found', message: 'No MCP server "nope"' });
  });

  it('adds a server, with a bearer token or headers read outside the arguments', async () => {
    const plain = await mnfst([...ADD, '--slug', 'gh']);
    expect(plain.calls).toEqual([{ call: 'POST /mcp-servers', body: { ...BASE, slug: 'gh' } }]);

    const env = await mnfst([...ADD, '--credential-env', 'TOKEN'], [{}], { env: { TOKEN: 't-1' } });
    expect(env.calls[0]!.body).toEqual({ ...BASE, auth_type: 'bearer', token: 't-1' });
    const stdin = await mnfst([...ADD, '--credential-stdin'], [{}], { stdin: 't-2\n' });
    expect(stdin.calls[0]!.body).toEqual({ ...BASE, auth_type: 'bearer', token: 't-2' });

    const headers = await mnfst(
      [...ADD, '--header-env', 'X-Key=KEY', '--header-env', 'X-Team=TEAM'],
      [{}],
      { env: { KEY: 'k', TEAM: 'a' } },
    );
    expect(headers.calls[0]!.body).toEqual({
      ...BASE,
      auth_type: 'headers',
      headers: { 'X-Key': 'k', 'X-Team': 'a' },
    });
  });

  it.each(['X-Key', '=KEY', 'X-Key=', 'X-Key=a=b'])('refuses --header-env %s', async (pair) => {
    const { code, calls, out } = await mnfst([...ADD, '--header-env', pair]);
    expect({ code, calls, error: out['error'] }).toEqual({
      code: 1,
      calls: [],
      error: 'invalid_flag',
    });
  });

  it('does not print a header value pasted in place of a variable name', async () => {
    const { code, calls, text } = await mnfst([...ADD, '--header-env', 'X-Key=pasted-secret']);
    expect([code, calls]).toEqual([1, []]);
    expect(text).toContain('X-Key');
    expect(text).not.toContain('pasted-secret');
  });

  it('refuses two ways to sign in', async () => {
    const both = ['--credential-env', 'TOKEN', '--header-env', 'X-Key=KEY'];
    const { code, calls, out } = await mnfst([...ADD, ...both]);
    expect([code, calls, out['error']]).toEqual([1, [], 'invalid_flag']);
  });

  it('updates only what the flags name', async () => {
    const flags = ['--name', 'GH', '--endpoint', 'https://y.test/mcp', '--slug', 'gh'];
    const { calls } = await mnfst(
      ['update', 'github', ...flags, '--no-credentials'],
      [SERVERS, {}],
    );
    expect(calls).toEqual([
      LOOKUP,
      {
        call: 'PATCH /mcp-servers/id-1',
        body: { name: 'GH', url: 'https://y.test/mcp', slug: 'gh', auth_type: 'none' },
      },
    ]);
    const nothing = await mnfst(['update', 'github']);
    expect(nothing).toMatchObject({ code: 1, calls: [], out: { error: 'missing_flag' } });
  });

  it('refreshes a server', async () => {
    const { calls } = await mnfst(['refresh', 'github'], [SERVERS, {}]);
    expect(calls[1]).toEqual({ call: 'POST /mcp-servers/id-1/refresh-tools' });
  });

  it('deletes a server only with --yes', async () => {
    const refused = await mnfst(['delete', 'github']);
    expect(refused).toMatchObject({ code: 1, calls: [], out: { error: 'confirmation_required' } });
    const done = await mnfst(['delete', 'github', '--yes'], [SERVERS, { deleted: true }]);
    expect(done.calls[1]).toEqual({ call: 'DELETE /mcp-servers/id-1' });
    expect(done.out).toEqual({ deleted: true });
  });

  it.each([
    [['enable'], { enabled: true }],
    [['enable', '--tools', 'echo, add'], { enabled: true, allowed_tools: ['echo', 'add'] }],
    [['enable', '--all-tools'], { enabled: true, allowed_tools: null }],
    [['disable'], { enabled: false }],
  ])('%j sets the access of an agent', async ([verb, ...flags], body) => {
    const { calls, out } = await mnfst(
      [verb!, 'github', '--agent', 'My App', ...flags],
      [SERVERS, { enabled: body.enabled }],
    );
    expect(calls[1]).toEqual({ call: 'PUT /agents/my-app/mcp-servers/id-1', body });
    expect(out).toEqual({ agent: 'my-app', enabled: body.enabled });
  });

  it.each([
    ['--tools', 'echo', '--all-tools'],
    ['--tools', ' , '],
  ])('refuses an unclear tool list: %j', async (...flags) => {
    const { code, calls } = await mnfst(['enable', 'github', '--agent', 'a', ...flags]);
    expect([code, calls]).toEqual([1, []]);
  });

  it('reads the log, one page at a time', async () => {
    const page = { items: [{ tool: 'echo' }], next_cursor: 'c2' };
    const all = await mnfst(['calls'], [page]);
    expect(all.calls).toEqual([{ call: 'GET /mcp-tool-calls' }]);
    expect(all.out).toEqual({ count: 1, next_cursor: 'c2', calls: page.items });
    const filters = ['--status', 'failed', '--limit', '5', '--cursor', 'c1'];
    const some = await mnfst(
      ['calls', '--agent', 'a', '--server', 'github', ...filters],
      [SERVERS, page],
    );
    expect(some.calls[1]).toEqual({
      call: 'GET /mcp-tool-calls?agent_name=a&server_id=id-1&status=failed&limit=5&cursor=c1',
    });
  });

  it.each([
    ['--status', 'ok'],
    ['--limit', '0'],
    ['--limit', '101'],
    ['--limit', '2.5'],
  ])('refuses %s %s', async (...flags) => {
    const { code, calls, out } = await mnfst(['calls', ...flags]);
    expect([code, calls, out['error']]).toEqual([1, [], 'invalid_flag']);
  });
});
