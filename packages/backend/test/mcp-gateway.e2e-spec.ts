import { TEST_OTLP_KEY } from './helpers';
import { McpGatewayHarness } from './mcp-gateway-harness';
import { startMcpUpstream } from './mcp-upstream-server';

const h = McpGatewayHarness.forSuite();

describe('/v1/mcp', () => {
  it('offers nothing until a server is turned on, then its tools under the prefix', async () => {
    const server = await h.addServer({ name: 'My Tools', url: h.open.url });
    expect(server).toMatchObject({ slug: 'my-tools', tool_count: 3, last_error: null });
    const client = await h.connect();
    expect((await client.listTools()).tools).toEqual([]);

    await h.setAccess(server.id, { enabled: true });
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([
      'my-tools_add',
      'my-tools_fail',
      'my-tools_slow',
    ]);
    expect(tools[0]).toMatchObject({
      title: 'Add',
      description: 'Adds two numbers',
      annotations: { readOnlyHint: true },
      inputSchema: { type: 'object', required: ['a', 'b'] },
    });
    await client.close();
  });

  it.each(['legacy', 'auto'] as const)('forwards a call and logs it (%s client)', async (mode) => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    h.open.received.length = 0;
    const client = await h.connect(TEST_OTLP_KEY, mode);
    await client.listTools();
    const result = await client.callTool({ name: 'calc_add', arguments: { a: 2, b: 3 } });
    expect(result).toMatchObject({
      content: [{ type: 'text', text: '5' }],
      structuredContent: { sum: 5 },
    });
    await client.close();

    const row = await h.lastCall('add');
    expect(row).toMatchObject({
      agent_name: 'test-agent',
      server_name: 'Calc',
      server_slug: 'calc',
      status: 'success',
      error: null,
    });
    // Nothing the agent sent in its headers reaches the upstream server.
    const sent = JSON.stringify(h.open.received);
    expect(h.open.received.length).toBeGreaterThan(0);
    expect(sent).not.toContain(TEST_OTLP_KEY);
    expect(sent).not.toContain('inbound');
    // Nor does the call enter the LLM ledger.
    const [{ count }] = await h.db.query('SELECT COUNT(*)::int AS count FROM requests');
    expect(count).toBe(0);
  });

  it('passes on an error of the tool itself', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const client = await h.connect();
    await expect(client.callTool({ name: 'calc_fail', arguments: {} })).resolves.toMatchObject({
      isError: true,
      content: [{ text: 'the tool says no' }],
    });
    expect(await h.lastCall('fail')).toMatchObject({ status: 'tool_error', error: null });
    await client.close();
  });

  it('refuses a tool that is off, at once and as a protocol error', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const client = await h.connect();
    await h.setAccess(server.id, { allowed_tools: ['fail'] });
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['calc_fail']);
    await expect(
      client.callTool({ name: 'calc_add', arguments: { a: 1, b: 1 } }),
    ).rejects.toMatchObject({ code: -32602, message: expect.stringContaining('Unknown tool') });
    expect(await h.lastCall('add')).toMatchObject({
      status: 'refused',
      error: 'This tool is off for the key.',
    });
    await client.close();
  });

  it('refuses a server that is off, and keeps its tool list for later', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true, allowed_tools: ['add'] });
    await h.setAccess(server.id, { enabled: false });
    const client = await h.connect();
    await expect(client.callTool({ name: 'calc_add' })).rejects.toMatchObject({ code: -32602 });
    expect(await h.lastCall('add')).toMatchObject({ error: 'This server is off for the key.' });
    const { body } = await h.setAccess(server.id, { enabled: true });
    expect(body.allowed_tools).toEqual(['add']);
    await client.close();
  });

  it('answers a timeout with a tool error the model can read', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const client = await h.connect();
    const text = 'The MCP server "Calc" did not answer within 1 second.';
    await expect(client.callTool({ name: 'calc_slow' })).resolves.toMatchObject({
      isError: true,
      content: [{ type: 'text', text }],
    });
    expect(await h.lastCall('slow')).toMatchObject({ status: 'failed', error: text });
    await client.close();
  });

  it('logs a call the agent gave up on', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const gone = new AbortController();
    const answer = fetch(`${h.origin}/v1/mcp`, {
      method: 'POST',
      signal: gone.signal,
      headers: {
        Authorization: `Bearer ${TEST_OTLP_KEY}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'calc_slow', arguments: {} },
      }),
    });
    const left = expect(answer).rejects.toThrow();
    await h.open.slowStarted();
    gone.abort();
    await left;
    expect(await h.lastCall('slow')).toMatchObject({ status: 'cancelled' });
  });

  it('keeps the tools of a server that went down, and says so when called', async () => {
    const doomed = await startMcpUpstream();
    const server = await h.addServer({ name: 'Doomed', url: doomed.url });
    await h.setAccess(server.id, { enabled: true });
    await doomed.close();
    const { body } = await h
      .as(h.api().post(`/api/v1/mcp-servers/${server.id}/refresh-tools`))
      .expect(201);
    expect(body).toMatchObject({ tool_count: 3, last_error: expect.stringContaining('reach') });
    const client = await h.connect();
    expect((await client.listTools()).tools).toHaveLength(3);
    await expect(client.callTool({ name: 'doomed_add' })).resolves.toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('"Doomed" (ECONNREFUSED)') }],
    });
    await client.close();
  });

  it('takes one key: no credential, no method but POST, no batch', async () => {
    const initialize = { jsonrpc: '2.0', id: 7, method: 'ping' };
    const refused = await h.api().post('/v1/mcp').send(initialize).expect(401);
    expect(refused.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(refused.headers['www-authenticate']).not.toContain('resource_metadata');
    expect(refused.body).toMatchObject({ jsonrpc: '2.0', id: 7 });
    expect(refused.body.error.message).toContain('M001');

    for (const method of ['get', 'delete'] as const) {
      const answer = await h.api()[method]('/v1/mcp').expect(405);
      expect(answer.headers['allow']).toBe('POST');
    }
    await h
      .api()
      .post('/v1/mcp')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .send([initialize, initialize])
      .expect(400);
  });

  it('does not open a subscription stream', async () => {
    const answer = await h
      .api()
      .post('/v1/mcp')
      .set('Authorization', `Bearer ${TEST_OTLP_KEY}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('Mcp-Method', 'subscriptions/listen')
      .set('Mcp-Protocol-Version', '2026-07-28')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'subscriptions/listen',
        params: {
          notifications: { toolsListChanged: true },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
            'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '1' },
          },
        },
      });
    expect(answer.text).toContain('error');
  });
});
