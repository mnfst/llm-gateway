import { ArgumentsHost, HttpException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { McpGatewayExceptionFilter } from './mcp-gateway-exception.filter';

const config = {
  get: (key: string) => (key === 'app.betterAuthUrl' ? 'https://m.example.com' : undefined),
} as unknown as ConfigService;

function answer(error: HttpException, body?: unknown) {
  const res = { set: jest.fn(), status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  const http = { getRequest: () => ({ body }), getResponse: () => res };
  new McpGatewayExceptionFilter(config).catch(error, {
    switchToHttp: () => http,
  } as unknown as ArgumentsHost);
  return { res, status: res.status.mock.calls[0][0], json: res.json.mock.calls[0][0] };
}

describe('McpGatewayExceptionFilter', () => {
  it('answers a bad key with 401, a challenge and the documented code', () => {
    const { res, status, json } = answer(new UnauthorizedException('Invalid API key'), { id: 4 });
    expect(status).toBe(401);
    expect(res.set).toHaveBeenCalledWith('WWW-Authenticate', expect.stringMatching(/^Bearer/));
    expect(json).toMatchObject({ jsonrpc: '2.0', id: 4, error: { code: -32000 } });
    expect(json.error.message).toContain('M005');
  });

  it('points a plan refusal at the upgrade page', () => {
    const { res, status, json } = answer(new HttpException('limit', 402), { id: 'x' });
    expect([status, json.id]).toEqual([402, 'x']);
    expect(json.error.message).toContain('M204');
    expect(json.error.message).toContain('/upgrade?reason=requests');
    expect(res.set).not.toHaveBeenCalled();
  });

  it('keeps any other message, with a null id when there is none', () => {
    expect(answer(new HttpException('Slow down', 429)).json).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: 'Slow down' },
    });
  });
});
