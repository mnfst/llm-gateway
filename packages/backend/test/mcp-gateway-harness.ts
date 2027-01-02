import type { INestApplication } from '@nestjs/common';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { DataSource } from 'typeorm';
import type { McpServerDetail, McpToolCallRow } from 'manifest-shared';
import { settlePendingWork } from '../src/common/utils/pending-work';
import { createTestApp, TEST_API_KEY, TEST_OTLP_KEY } from './helpers';
import { startMcpUpstream, UPSTREAM_TOKEN, type McpUpstream } from './mcp-upstream-server';

/** The app, listening, with two real MCP servers to connect to it. */
export class McpGatewayHarness {
  app!: INestApplication;
  db!: DataSource;
  origin!: string;
  open!: McpUpstream;
  /** Takes `UPSTREAM_TOKEN` only. */
  secured!: McpUpstream;

  /** Registers the hooks that start it once and empty it before each test. */
  static forSuite(): McpGatewayHarness {
    const harness = new McpGatewayHarness();
    beforeAll(() => harness.start(), 60_000);
    beforeEach(() => harness.reset());
    afterAll(() => harness.stop());
    return harness;
  }

  api() {
    return request(this.app.getHttpServer());
  }

  /** A management request of the test tenant. */
  as(test: request.Test): request.Test {
    return test.set('x-api-key', TEST_API_KEY);
  }

  async connect(key = TEST_OTLP_KEY, mode: 'legacy' | 'auto' = 'legacy'): Promise<Client> {
    const client = new Client({ name: 'e2e', version: '1.0.0' }, { versionNegotiation: { mode } });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${this.origin}/v1/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${key}`, 'X-Private': 'inbound' } },
      }),
    );
    return client;
  }

  async addServer(body: Record<string, unknown>): Promise<McpServerDetail> {
    return (await this.as(this.api().post('/api/v1/mcp-servers')).send(body).expect(201)).body;
  }

  setAccess(id: string, body: Record<string, unknown>) {
    return this.as(this.api().put(`/api/v1/agents/test-agent/mcp-servers/${id}`))
      .send(body)
      .expect(200);
  }

  /** The log is written after the answer, so wait for it. */
  async lastCall(tool: string): Promise<McpToolCallRow> {
    for (let attempt = 0; attempt < 50; attempt++) {
      const { body } = await this.as(this.api().get('/api/v1/mcp-tool-calls')).expect(200);
      const row = body.items.find((item: McpToolCallRow) => item.tool === tool);
      if (row) return row;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`No logged call to ${tool}`);
  }

  private async start(): Promise<void> {
    process.env['MCP_TOOL_TIMEOUT_MS'] = '1000';
    [this.open, this.secured] = await Promise.all([
      startMcpUpstream(),
      startMcpUpstream(UPSTREAM_TOKEN),
    ]);
    this.app = await createTestApp();
    await this.app.listen(0, '127.0.0.1');
    const { port } = this.app.getHttpServer().address() as AddressInfo;
    this.origin = `http://127.0.0.1:${port}`;
    this.db = this.app.get(DataSource);
  }

  private async reset(): Promise<void> {
    // The log of the last test may still be on its way to the database.
    await settlePendingWork(5000);
    await this.db.query('DELETE FROM mcp_tool_calls');
    await this.db.query('DELETE FROM mcp_servers');
    this.open.received.length = 0;
    this.open.extraTools.length = 0;
    this.secured.received.length = 0;
    this.secured.extraTools.length = 0;
  }

  private async stop(): Promise<void> {
    delete process.env['MCP_TOOL_TIMEOUT_MS'];
    await this.app.close();
    await Promise.all([this.open.close(), this.secured.close()]);
  }
}
