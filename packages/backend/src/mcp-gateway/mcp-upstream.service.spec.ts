import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startMcpUpstream, UPSTREAM_TOKEN, type McpUpstream } from '../../test/mcp-upstream-server';
import type { StoredMcpTool } from '../entities/mcp-server.entity';
import { encryptHeaders } from './mcp-credentials';
import { McpUpstreamService, assertAllowedUrl, type UpstreamServer } from './mcp-upstream.service';
import { McpCallCancelledError } from './upstream-error';
import * as config from './mcp-gateway.config';

const service = new McpUpstreamService();
const open: Server[] = [];
let upstream: McpUpstream;
let secured: McpUpstream;

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  open.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}

const at = (url: string, rest: Partial<UpstreamServer> = {}): UpstreamServer => ({
  name: 'Demo',
  url,
  credentials_encrypted: null,
  protocol_era: null,
  ...rest,
});
const tool = (name: string) => ({ name, inputSchema: { type: 'object' } }) as StoredMcpTool;
const call = (server: UpstreamServer, name: string, args?: Record<string, unknown>) =>
  service.callTool(server, tool(name), args, new AbortController().signal);

type Message = { id?: number; method: string; params?: { cursor?: string } };

/** A minimal server of the 2025 protocol, whose `tools/list` the test writes. */
function legacyServer(answer: (message: Message) => unknown): RequestListener {
  return (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (req.method !== 'POST') return res.writeHead(200).end();
      const message = JSON.parse(Buffer.concat(chunks).toString()) as Message;
      if (message.id === undefined) return res.writeHead(202).end();
      const result =
        message.method === 'initialize'
          ? {
              protocolVersion: '2025-06-18',
              capabilities: { tools: {} },
              serverInfo: { name: 'old', version: '1' },
            }
          : answer(message);
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' });
      res.end(
        JSON.stringify(
          result
            ? { jsonrpc: '2.0', id: message.id, result }
            : { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'No method' } },
        ),
      );
    });
  };
}

beforeAll(async () => {
  process.env['BETTER_AUTH_SECRET'] ??= 'a-secret-of-more-than-32-characters!!';
  [upstream, secured] = await Promise.all([startMcpUpstream(), startMcpUpstream(UPSTREAM_TOKEN)]);
});

afterEach(() => {
  delete process.env['MCP_TOOL_TIMEOUT_MS'];
  jest.restoreAllMocks();
});

afterAll(async () => {
  const closing = open.map((server) => {
    const closed = new Promise<unknown>((resolve) => server.close(resolve));
    server.closeAllConnections();
    return closed;
  });
  await Promise.all([...closing, upstream.close(), secured.close()]);
});

describe('McpUpstreamService', () => {
  it('reads the tools, and tells the generation of the protocol', async () => {
    const list = await service.listTools(at(upstream.url));
    expect(list.era).toBe('modern');
    expect(list.tools.map(({ name }) => name)).toEqual(['add', 'fail', 'slow']);
    expect(list.invalid).toEqual([]);
  });

  it('calls a tool on a server of either generation', async () => {
    await expect(call(at(upstream.url), 'add', { a: 1, b: 2 })).resolves.toMatchObject({
      structuredContent: { sum: 3 },
    });
    await expect(
      call(at(upstream.url, { protocol_era: 'legacy' }), 'add', { a: 1, b: 2 }),
    ).resolves.toMatchObject({ structuredContent: { sum: 3 } });
  });

  it('signs in with the stored headers', async () => {
    const credentials = encryptHeaders({ Authorization: `Bearer ${UPSTREAM_TOKEN}` });
    const server = at(secured.url, { credentials_encrypted: credentials });
    await expect(call(server, 'add', { a: 1, b: 1 })).resolves.toMatchObject({
      structuredContent: { sum: 2 },
    });
  });

  it('tells refused credentials from missing ones, and from unreadable ones', async () => {
    await expect(service.listTools(at(secured.url))).rejects.toThrow('asks for credentials');
    const wrong = encryptHeaders({ Authorization: 'Bearer wrong-token' });
    await expect(
      service.listTools(at(secured.url, { credentials_encrypted: wrong })),
    ).rejects.toThrow('refused the credentials');
    await expect(
      service.listTools(at(secured.url, { credentials_encrypted: 'garbage' })),
    ).rejects.toThrow('can no longer read the credentials');
  });

  it('follows pages, and sets aside entries that are not valid tools', async () => {
    const url = await listen(
      legacyServer(({ method, params }) => {
        if (method !== 'tools/list') return null;
        if (params?.cursor === 'p3') return { tools: [], nextCursor: 'for-ever' };
        return params?.cursor
          ? { tools: [tool('two'), tool('one'), { title: 'nameless' }], nextCursor: 'p3' }
          : { tools: [tool('one'), { name: 'odd', inputSchema: 'text' }], nextCursor: 'p2' };
      }),
    );
    const list = await service.listTools(at(url));
    expect(list.era).toBe('legacy');
    expect(list.tools.map(({ name }) => name)).toEqual(['one', 'two']);
    expect(list.invalid).toEqual([
      { name: 'odd', reason: expect.stringContaining('not allow') },
      { name: 'one', reason: expect.stringContaining('another tool') },
      { name: '(no name)', reason: expect.stringContaining('not allow') },
    ]);
  });

  it('takes a limited number of tools', async () => {
    const tools = Array.from({ length: 1005 }, (_, index) => tool(`t${index}`));
    const url = await listen(legacyServer(() => ({ tools })));
    const list = await service.listTools(at(url));
    expect(list.tools).toHaveLength(1000);
    expect(list.invalid).toEqual([{ name: 't1000', reason: expect.stringContaining('1000') }]);
  });

  it('reads no tools from a server that has none', async () => {
    const url = await listen((req, res) => {
      legacyServer(() => null)(req, {
        writeHead: (...args: Parameters<typeof res.writeHead>) => {
          res.writeHead(...args);
          return res;
        },
        end: (body?: string) => res.end(body?.replace('{"tools":{}}', '{}')),
      } as unknown as typeof res);
    });
    await expect(service.listTools(at(url))).resolves.toMatchObject({ tools: [], invalid: [] });
  });

  it('tries the older protocol when a server fails on the newer one', async () => {
    let first = true;
    const legacy = legacyServer(() => ({ tools: [tool('old')] }));
    const url = await listen((req, res) => {
      if (!first) return legacy(req, res);
      first = false;
      res.writeHead(500).end('<html>boom</html>');
    });
    const list = await service.listTools(at(url));
    expect(list.tools.map(({ name }) => name)).toEqual(['old']);
  });

  it('names the status of a server that keeps failing', async () => {
    const url = await listen((_req, res) => res.writeHead(503).end('<html>down</html>'));
    await expect(service.listTools(at(url))).rejects.toThrow(
      'The MCP server "Demo" answered with HTTP 503.',
    );
  });

  it('passes on what a server says when it refuses a request', async () => {
    const url = await listen(legacyServer(() => null));
    await expect(call(at(url), 'any')).rejects.toThrow('refused the request: No method');
  });

  it('never follows a redirect to another host', async () => {
    const target = jest.fn();
    const elsewhere = await listen((req, res) => {
      target(req.headers);
      res.end();
    });
    const url = await listen((_req, res) =>
      res.writeHead(307, { location: elsewhere.replace('127.0.0.1', 'localhost') }).end(),
    );
    const credentials = encryptHeaders({ Authorization: 'Bearer do-not-leak' });
    await expect(
      service.listTools(at(url, { credentials_encrypted: credentials })),
    ).rejects.toThrow();
    expect(target).not.toHaveBeenCalled();
  });

  it('cuts an answer that is too large', async () => {
    const big = 'x'.repeat(3 * 1024 * 1024);
    const url = await listen(
      legacyServer(() => ({ tools: [{ ...tool('big'), description: big }] })),
    );
    await expect(service.listTools(at(url))).rejects.toThrow('more than 2 MB');
  });

  it('stops at the timeout, and when the caller leaves', async () => {
    process.env['MCP_TOOL_TIMEOUT_MS'] = '400';
    await expect(call(at(upstream.url), 'slow')).rejects.toThrow('within 0.4 seconds');
    delete process.env['MCP_TOOL_TIMEOUT_MS'];

    const caller = new AbortController();
    setTimeout(() => caller.abort(), 100);
    await expect(
      service.callTool(at(upstream.url), tool('slow'), {}, caller.signal),
    ).rejects.toBeInstanceOf(McpCallCancelledError);
    await expect(
      service.callTool(at(upstream.url), tool('add'), {}, AbortSignal.abort()),
    ).rejects.toBeInstanceOf(McpCallCancelledError);
  });

  it('checks the address again before it connects', async () => {
    const previous = process.env['MANIFEST_MODE'];
    process.env['SKIP_SSRF_VALIDATION'] = 'false';
    process.env['MANIFEST_MODE'] = 'cloud';
    try {
      upstream.received.length = 0;
      await expect(call(at(upstream.url), 'add')).rejects.toThrow('not allowed');
      expect(upstream.received).toEqual([]);
      process.env['MANIFEST_MODE'] = 'selfhosted';
      await expect(assertAllowedUrl(upstream.url)).resolves.toBeUndefined();
    } finally {
      delete process.env['SKIP_SSRF_VALIDATION'];
      if (previous === undefined) delete process.env['MANIFEST_MODE'];
      else process.env['MANIFEST_MODE'] = previous;
    }
  });
});

describe('timeouts', () => {
  it('reads MCP_TOOL_TIMEOUT_MS, and keeps lists under 20 seconds', () => {
    expect(config.toolTimeoutMs()).toBe(60_000);
    expect(config.listTimeoutMs()).toBe(20_000);
    process.env['MCP_TOOL_TIMEOUT_MS'] = '5000';
    expect([config.toolTimeoutMs(), config.listTimeoutMs()]).toEqual([5000, 5000]);
    process.env['MCP_TOOL_TIMEOUT_MS'] = '99999999999';
    expect(config.toolTimeoutMs()).toBe(2_147_483_647);
    process.env['MCP_TOOL_TIMEOUT_MS'] = 'soon';
    expect(config.toolTimeoutMs()).toBe(60_000);
  });
});
