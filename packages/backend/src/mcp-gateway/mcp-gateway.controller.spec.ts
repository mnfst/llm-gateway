import { ForbiddenException, HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ProtocolError } from '@modelcontextprotocol/server';
import { EventEmitter } from 'node:events';
import type { PlanService } from '../billing/plan.service';
import { ManifestError } from '../common/errors/manifest-error';
import type { ProxyRateLimiter } from '../routing/proxy/proxy-rate-limiter';
import { McpGatewayController } from './mcp-gateway.controller';
import type { McpGatewayService } from './mcp-gateway.service';
import { McpCallCancelledError } from './upstream-error';

type Handled = Parameters<McpGatewayController['handle']>;

function response() {
  const res = Object.assign(new EventEmitter(), {
    closed: false,
    headers: {} as Record<string, string>,
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    set(name: string, value: string) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    send(body: string) {
      // A client of the 2025 protocol gets its one answer as an event.
      const data = /^data: (.+)$/m.exec(body)?.[1] ?? body;
      res.body = data ? JSON.parse(data) : undefined;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
  });
  return res;
}

function setup() {
  const gateway = { listTools: jest.fn(), callTool: jest.fn(), recordRefusal: jest.fn() };
  const limiter = {
    checkLimit: jest.fn(),
    checkIpLimit: jest.fn(),
    acquireSlot: jest.fn(),
    releaseSlot: jest.fn(),
  };
  const plan = { assertWithinRequestLimit: jest.fn().mockResolvedValue(undefined) };
  const config = { get: jest.fn(() => undefined) };
  const controller = new McpGatewayController(
    gateway as unknown as McpGatewayService,
    limiter as unknown as ProxyRateLimiter,
    plan as unknown as PlanService,
    config as unknown as ConfigService,
  );
  const send = async (body: unknown, res = response(), ip: string | undefined = '1.2.3.4') => {
    const req = {
      body,
      ip,
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        authorization: 'Bearer mnfst_x',
        'mcp-odd': ['a', 'b'],
      },
      ingestionContext: { tenantId: 't1', agentId: 'a1' },
    };
    await controller.handle(req as unknown as Handled[0], res as unknown as Handled[1]);
    return res;
  };
  return { controller, gateway, limiter, plan, send };
}

const message = (method: string, params: unknown = {}) => ({
  jsonrpc: '2.0',
  id: 1,
  method,
  params,
});
const toolCall = message('tools/call', { name: 'demo_plain', arguments: { a: 1 } });

describe('McpGatewayController', () => {
  it('answers 405 to GET and DELETE', () => {
    const { controller } = setup();
    for (const method of ['rejectGet', 'rejectDelete'] as const) {
      const res = response();
      controller[method](res as unknown as Handled[1]);
      expect(res).toMatchObject({ statusCode: 405, headers: { allow: 'POST' } });
    }
  });

  it('lists and calls tools, and gives the slot back', async () => {
    const { gateway, limiter, send } = setup();
    const tool = { name: 'demo_plain', inputSchema: { type: 'object' } };
    gateway.listTools.mockResolvedValue([tool]);
    expect((await send(message('tools/list'))).body).toMatchObject({ result: { tools: [tool] } });
    gateway.callTool.mockResolvedValue({ result: { content: [{ type: 'text', text: 'hi' }] } });
    const res = await send(toolCall);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ result: { content: [{ text: 'hi' }] } });
    expect(gateway.callTool).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', agentId: 'a1' }),
      'demo_plain',
      { a: 1 },
      expect.any(AbortSignal),
    );
    expect(limiter.releaseSlot).toHaveBeenCalledTimes(2);
  });

  it('passes a protocol error on, and hides an internal one', async () => {
    const { controller, gateway, limiter, send } = setup();
    expect(controller).toBeDefined();
    gateway.callTool.mockRejectedValueOnce(new ProtocolError(-32602, 'Unknown tool: x'));
    expect((await send(toolCall)).body).toMatchObject({ error: { code: -32602 } });
    gateway.callTool.mockRejectedValueOnce(new McpCallCancelledError());
    await send(toolCall);
    for (const bug of [new Error('relation "x" does not exist'), 'odd']) {
      gateway.callTool.mockRejectedValueOnce(bug);
      const { body } = await send(toolCall);
      expect(body).toMatchObject({ error: { code: -32603, message: 'Internal error' } });
    }
    expect(limiter.releaseSlot).toHaveBeenCalledTimes(4);
  });

  it('aborts the upstream call when the caller leaves', async () => {
    const { gateway, send } = setup();
    const res = response();
    gateway.callTool.mockImplementation(async (_caller, _name, _args, signal: AbortSignal) => {
      expect(signal.aborted).toBe(false);
      res.emit('close');
      expect(signal.aborted).toBe(true);
      return { result: { content: [] } };
    });
    await send(toolCall, res);

    const gone = Object.assign(response(), { closed: true });
    gateway.callTool.mockImplementation(async (_caller, _name, _args, signal: AbortSignal) => {
      expect(signal.aborted).toBe(true);
      return { result: { content: [] } };
    });
    await send(toolCall, gone);
    expect(gateway.callTool).toHaveBeenCalledTimes(2);
  });

  it('logs a tool call a limit refused, and takes no slot', async () => {
    const { gateway, limiter, plan, send } = setup();
    limiter.checkLimit.mockImplementationOnce(() => {
      throw new ManifestError('M201', 429);
    });
    await expect(send(toolCall)).rejects.toThrow(HttpException);
    expect(gateway.recordRefusal).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1' }),
      'demo_plain',
      expect.stringContaining('M201'),
      expect.any(Number),
    );

    plan.assertWithinRequestLimit.mockRejectedValueOnce(new ForbiddenException('no'));
    await expect(send(message('tools/call', { name: 3 }))).rejects.toThrow('no');
    expect(gateway.recordRefusal.mock.calls[1].slice(1, 3)).toEqual(['', 'no']);

    plan.assertWithinRequestLimit.mockRejectedValueOnce(new Error('db down'));
    await expect(send(toolCall)).rejects.toThrow('db down');
    plan.assertWithinRequestLimit.mockRejectedValueOnce(new ForbiddenException('no'));
    await expect(send(message('tools/list'), response(), undefined)).rejects.toThrow('no');
    expect(gateway.recordRefusal).toHaveBeenCalledTimes(2);
    expect(limiter.acquireSlot).not.toHaveBeenCalled();
    expect(limiter.releaseSlot).not.toHaveBeenCalled();
  });

  it('refuses a batch, and a caller over the IP limit, whatever its address', async () => {
    const { controller, limiter, send } = setup();
    await expect(send([toolCall, toolCall])).rejects.toThrow('batches are not supported');
    expect(limiter.acquireSlot).not.toHaveBeenCalled();
    limiter.checkIpLimit.mockImplementationOnce(() => {
      throw new ManifestError('M202', 429);
    });
    const req = {
      body: toolCall,
      headers: {},
      ingestionContext: { tenantId: 't1', agentId: 'a1' },
    };
    await expect(
      controller.handle(req as unknown as Handled[0], response() as unknown as Handled[1]),
    ).rejects.toThrow();
    expect(limiter.checkIpLimit).toHaveBeenLastCalledWith('');
  });
});
