import { serverRow } from '../../test/mcp-fixtures';
import type { McpAccessService } from './mcp-access.service';
import { McpGatewayService } from './mcp-gateway.service';
import type { McpServersService } from './mcp-servers.service';
import type { McpToolCallsService } from './mcp-tool-calls.service';
import type { McpUpstreamService } from './mcp-upstream.service';
import { McpCallCancelledError, McpUpstreamError } from './upstream-error';

const caller = { tenantId: 't1', agentId: 'a1' };
const signal = new AbortController().signal;
const outputSchema = { type: 'object' };

function setup() {
  const server = serverRow();
  const access = {
    granted: jest
      .fn()
      .mockResolvedValue([{ server, tools: [{ name: 'plain', inputSchema: { odd: 1 } }] }]),
    lookup: jest.fn().mockResolvedValue({ server, tool: { name: 'plain', outputSchema } }),
  };
  const servers = { refreshStale: jest.fn() };
  const upstream = { callTool: jest.fn() };
  const calls = { record: jest.fn() };
  const service = new McpGatewayService(
    access as unknown as McpAccessService,
    servers as unknown as McpServersService,
    upstream as unknown as McpUpstreamService,
    calls as unknown as McpToolCallsService,
  );
  const logged = () => calls.record.mock.calls.map(([row]) => row);
  return { server, access, servers, upstream, service, logged };
}

describe('McpGatewayService', () => {
  it('lists the granted tools under the prefix, schema untouched', async () => {
    const { server, servers, service } = setup();
    expect(await service.listTools(caller)).toEqual([
      { name: 'demo_plain', inputSchema: { odd: 1 } },
    ]);
    expect(servers.refreshStale).toHaveBeenCalledWith([server]);
  });

  it('forwards a call and logs the outcome, the error of a tool included', async () => {
    const { server, upstream, service, logged } = setup();
    const result = { content: [] };
    upstream.callTool.mockResolvedValueOnce(result);
    expect(await service.callTool(caller, 'demo_plain', { a: 1 }, signal)).toEqual({
      result,
      outputSchema,
    });
    expect(upstream.callTool).toHaveBeenCalledWith(
      server,
      { name: 'plain', outputSchema },
      { a: 1 },
      signal,
    );
    upstream.callTool.mockResolvedValueOnce({ content: [], isError: true });
    await service.callTool(caller, 'demo_plain', undefined, signal);
    expect(logged()).toMatchObject([
      { ...caller, serverId: 's1', serverSlug: 'demo', tool: 'plain', status: 'success' },
      { status: 'tool_error', error: undefined },
    ]);
  });

  it('answers the same protocol error for any tool the key cannot use', async () => {
    const { server, access, service, logged } = setup();
    access.lookup.mockResolvedValueOnce({ server: null, refusal: 'No such prefix.' });
    await expect(service.callTool(caller, 'x_y', {}, signal)).rejects.toMatchObject({
      code: -32602,
      message: expect.stringContaining('Unknown tool: x_y'),
    });
    access.lookup.mockResolvedValueOnce({ server, refusal: 'Off.' });
    await expect(service.callTool(caller, 'noprefix', {}, signal)).rejects.toThrow(
      'Unknown tool: noprefix',
    );
    expect(logged()).toMatchObject([
      { serverId: null, serverSlug: 'x', tool: 'y', status: 'refused', error: 'No such prefix.' },
      { serverId: 's1', serverSlug: '', tool: 'noprefix', status: 'refused', error: 'Off.' },
    ]);
  });

  it('turns an upstream failure into a result the model can read', async () => {
    const { upstream, service, logged } = setup();
    upstream.callTool.mockRejectedValueOnce(new McpUpstreamError('"Demo" is down.'));
    expect(await service.callTool(caller, 'demo_plain', {}, signal)).toEqual({
      result: { content: [{ type: 'text', text: '"Demo" is down.' }], isError: true },
    });
    upstream.callTool.mockRejectedValueOnce(new McpCallCancelledError());
    await expect(service.callTool(caller, 'demo_plain', {}, signal)).rejects.toBeInstanceOf(
      McpCallCancelledError,
    );
    for (const bug of [new Error('a bug'), 'odd']) {
      upstream.callTool.mockRejectedValueOnce(bug);
      await expect(service.callTool(caller, 'demo_plain', {}, signal)).rejects.toBe(bug);
    }
    expect(logged().map(({ status, error }) => [status, error])).toEqual([
      ['failed', '"Demo" is down.'],
      ['cancelled', undefined],
      ['failed', 'a bug'],
      ['failed', 'odd'],
    ]);
  });

  it('logs a call refused by a limit', () => {
    const { service, logged } = setup();
    service.recordRefusal(caller, 'demo_plain', 'Too many', 5);
    expect(logged()).toEqual([
      {
        ...caller,
        serverId: null,
        serverSlug: 'demo',
        tool: 'plain',
        status: 'refused',
        error: 'Too many',
        startedAt: 5,
      },
    ]);
  });
});
