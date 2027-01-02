import { hashKey, keyPrefix } from '../src/common/utils/hash.util';
import { McpServersService } from '../src/mcp-gateway/mcp-servers.service';
import { TEST_TENANT_ID } from './helpers';
import { McpGatewayHarness } from './mcp-gateway-harness';
import { UPSTREAM_TOKEN } from './mcp-upstream-server';

const OTHER_KEY = 'mnfst_other-tenant-key-001';
const h = McpGatewayHarness.forSuite();

beforeAll(async () => {
  await h.db.query(
    `INSERT INTO tenants (id, name, owner_user_id, is_active) VALUES ('other-tenant', 'other', 'other-user', true)`,
  );
  await h.db.query(
    `INSERT INTO agents (id, name, is_active, tenant_id) VALUES ('other-agent', 'other-agent', true, 'other-tenant')`,
  );
  await h.db.query(
    `INSERT INTO agent_api_keys (id, key_hash, key_prefix, tenant_id, agent_id, is_active) VALUES ('other-key', $1, $2, 'other-tenant', 'other-agent', true)`,
    [hashKey(OTHER_KEY), keyPrefix(OTHER_KEY)],
  );
});

describe('credentials', () => {
  it('sends the bearer token, and never returns it', async () => {
    const server = await h.addServer({
      name: 'Private',
      url: h.secured.url,
      token: UPSTREAM_TOKEN,
    });
    expect(server).toMatchObject({
      auth_type: 'bearer',
      has_credentials: true,
      header_names: ['Authorization'],
      tool_count: 3,
    });
    await h.setAccess(server.id, { enabled: true });
    const client = await h.connect();
    await expect(
      client.callTool({ name: 'private_add', arguments: { a: 1, b: 1 } }),
    ).resolves.toMatchObject({ structuredContent: { sum: 2 } });
    await client.close();

    const answers = await Promise.all([
      h.as(h.api().get('/api/v1/mcp-servers')),
      h.as(h.api().get(`/api/v1/mcp-servers/${server.id}`)),
      h.as(h.api().get('/api/v1/agents/test-agent/mcp-servers')),
      h.as(h.api().get('/api/v1/mcp-tool-calls')),
    ]);
    expect(JSON.stringify(answers.map(({ body }) => body))).not.toContain(UPSTREAM_TOKEN);
    const [row] = await h.db.query('SELECT * FROM mcp_servers');
    expect(JSON.stringify(row)).not.toContain(UPSTREAM_TOKEN);
  });

  it('says the upstream server refused them, without quoting them', async () => {
    const server = await h.addServer({
      name: 'Private',
      url: h.secured.url,
      token: UPSTREAM_TOKEN,
    });
    await h.setAccess(server.id, { enabled: true });
    const { body } = await h
      .as(h.api().patch(`/api/v1/mcp-servers/${server.id}`))
      .send({ token: 'wrong-token-value' })
      .expect(200);
    expect(body.last_error).toContain('refused the credentials');
    const client = await h.connect();
    const result = await client.callTool({ name: 'private_add' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain('refused the credentials');
    const row = await h.lastCall('add');
    expect(row.status).toBe('failed');
    expect(JSON.stringify([result, row, body])).not.toContain('wrong-token-value');
    await client.close();
  });
});

describe('tenants', () => {
  it('cannot see, use or change the servers of another tenant', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const other = await h.connect(OTHER_KEY);
    expect((await other.listTools()).tools).toEqual([]);
    await expect(other.callTool({ name: 'calc_add' })).rejects.toMatchObject({ code: -32602 });
    await other.close();

    await h.db.query(`UPDATE mcp_servers SET tenant_id = 'other-tenant'`);
    const id = server.id;
    await h.as(h.api().get(`/api/v1/mcp-servers/${id}`)).expect(404);
    await h
      .as(h.api().patch(`/api/v1/mcp-servers/${id}`))
      .send({ name: 'Mine' })
      .expect(404);
    await h.as(h.api().delete(`/api/v1/mcp-servers/${id}`)).expect(404);
    await h.as(h.api().post(`/api/v1/mcp-servers/${id}/refresh-tools`)).expect(404);
    await h
      .as(h.api().put(`/api/v1/agents/test-agent/mcp-servers/${id}`))
      .send({ enabled: true })
      .expect(404);
    expect((await h.as(h.api().get('/api/v1/mcp-servers'))).body).toEqual({ servers: [] });
    // Even with a leftover access row, the key's own tenant decides.
    const mine = await h.connect();
    expect((await mine.listTools()).tools).toEqual([]);
    await mine.close();
    // The refused call above belongs to the other tenant's log.
    const { body } = await h.as(h.api().get('/api/v1/mcp-tool-calls'));
    expect(body.items).toEqual([]);
  });
});

describe('management', () => {
  it('numbers a prefix in use, refuses a taken one, and renames tools with it', async () => {
    const first = await h.addServer({ name: 'Calc', url: h.open.url });
    const second = await h.addServer({ name: 'Calc', url: h.open.url });
    expect([first.slug, second.slug]).toEqual(['calc', 'calc-2']);
    await h
      .as(h.api().patch(`/api/v1/mcp-servers/${second.id}`))
      .send({ slug: 'calc' })
      .expect(409);
    const { body } = await h
      .as(h.api().patch(`/api/v1/mcp-servers/${second.id}`))
      .send({ slug: 'sums' })
      .expect(200);
    expect(body.tools[0].exposed_name).toBe('sums_add');
  });

  it('shows a tool whose name cannot be offered, with the reason', async () => {
    h.open.extraTools.push('x'.repeat(125));
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    expect(server).toMatchObject({ tool_count: 3, skipped_tool_count: 1 });
    expect(server.skipped_tools[0]?.reason).toContain('128 characters');
  });

  it('reads an old tool list again in the background', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    h.open.extraTools.push('fresh');
    await h.db.query(`UPDATE mcp_servers SET refresh_attempted_at = NOW() - INTERVAL '2 hours'`);
    const client = await h.connect();
    expect((await client.listTools()).tools).toHaveLength(3);
    const servers = h.app.get(McpServersService);
    for (let attempt = 0; attempt < 50; attempt++) {
      if ((await servers.get(TEST_TENANT_ID, server.id)).tool_count === 4) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect((await client.listTools()).tools).toHaveLength(4);
    await client.close();
  });

  it('pages and filters the log', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const client = await h.connect();
    for (let i = 0; i < 3; i++) await client.callTool({ name: 'calc_fail' });
    await client.callTool({ name: 'calc_add', arguments: { a: 1, b: 1 } });
    await client.close();
    await h.lastCall('add');
    const log = (query: string) => h.as(h.api().get(`/api/v1/mcp-tool-calls?${query}`)).expect(200);

    const first = (await log('limit=3')).body;
    expect(first.items).toHaveLength(3);
    const rest = (await log(`limit=3&cursor=${encodeURIComponent(first.next_cursor)}`)).body;
    expect(rest).toMatchObject({ items: [{ tool: 'fail' }], next_cursor: null });
    expect((await log('status=tool_error&agent_name=test-agent')).body.items).toHaveLength(3);
    expect((await log(`server_id=${server.id}`)).body.items).toHaveLength(4);
    expect((await log('server_id=none')).body.items).toEqual([]);
    await h.as(h.api().get('/api/v1/mcp-tool-calls?cursor=nonsense')).expect(400);
  });

  it('gives a duplicated key the same access', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true, allowed_tools: ['add'] });
    const { body } = await h
      .as(h.api().post('/api/v1/agents/test-agent/duplicate'))
      .send({ name: 'mcp-copy' })
      .expect(201);
    expect(body.copied.mcpServers).toBe(1);
    const copy = await h.as(h.api().get('/api/v1/agents/mcp-copy/mcp-servers')).expect(200);
    expect(copy.body.servers[0]).toMatchObject({ enabled: true, allowed_tools: ['add'] });
  });

  it('deletes a server with the access to it, and keeps its log', async () => {
    const server = await h.addServer({ name: 'Calc', url: h.open.url });
    await h.setAccess(server.id, { enabled: true });
    const client = await h.connect();
    await client.callTool({ name: 'calc_fail' });
    await client.close();
    await h.lastCall('fail');
    await h.as(h.api().delete(`/api/v1/mcp-servers/${server.id}`)).expect(200);
    expect(await h.db.query('SELECT * FROM agent_mcp_servers')).toEqual([]);
    expect(await h.lastCall('fail')).toMatchObject({ server_name: null, server_slug: 'calc' });
  });
});
